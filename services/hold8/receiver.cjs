const { createHmac, timingSafeEqual, randomUUID } = require("node:crypto");
const mac = (key, label, body) =>
  createHmac("sha256", key)
    .update(label + "\n")
    .update(body)
    .digest("hex");
const valid = (s, w) =>
  typeof s === "string" &&
  /^[a-f0-9]{64}$/.test(s) &&
  timingSafeEqual(Buffer.from(s), Buffer.from(w));
const check = (b) => {
  if (!b) throw Error("closed");
};
const keyFor = (lookup, w, p, c) => {
  const k = lookup(w, p, c);
  check(Buffer.isBuffer(k) && k.length === 32);
  return k;
};
const path = "/private/hold8/v1";
const receiver =
  (lookup, commit, clock = Date.now) =>
  async (req) => {
    try {
      check(
        req.method === "POST" &&
          new URL(req.url).pathname === path &&
          req.headers.get("content-type") === "application/json",
      );
      const reader = req.body.getReader(),
        chunks = [];
      let total = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.length;
        if (total > 5334500) {
          await reader.cancel();
          throw Error("limit");
        }
        chunks.push(value);
      }
      const body = Buffer.concat(chunks).toString("utf8"),
        fields = JSON.parse(body);
      check(Array.isArray(fields) && fields.length === 8 && body === JSON.stringify(fields));
      const [w, p, c, t, n, i, h, b] = fields;
      check(
        [w, p, c, n, i, h, b].every((x) => typeof x === "string") &&
          Number.isSafeInteger(t) &&
          Math.abs(clock() - t) <= 60000,
      );
      const k = keyFor(lookup, w, p, c);
      check(
        valid(req.headers.get("x-hold-mac"), mac(k, "request", body)) &&
          /^[a-f0-9-]{36}$/.test(n) &&
          [i, h].every((x) => /^[a-f0-9]{64}$/.test(x)),
      );
      const packet = Buffer.from(b, "base64");
      check(packet.length >= 29 && packet.length <= 4000028 && packet.toString("base64") === b);
      check(
        (await commit(w, p, c, Buffer.from(i, "hex"), Buffer.from(h, "hex"), packet)) === "held",
      );
      return new Response(null, {
        status: 204,
        headers: { "x-hold-receipt": mac(k, "held", body), "cache-control": "no-store" },
      });
    } catch {
      return new Response(null, { status: 503 });
    }
  };
// Standalone receiver only. Never provide an administrative database connection.
exports.createHandler = (sql, routes) => {
  const keys = new Map();
  for (const { workspace, provider, channel, authentication } of routes) {
    const name = JSON.stringify([workspace, provider, channel]);
    check(
      !keys.has(name) &&
        /^[a-f0-9]{64}$/.test(authentication) &&
        ![...keys.values()].some((k) => k.toString("hex") === authentication),
    );
    keys.set(name, Buffer.from(authentication, "hex"));
  }
  return receiver(
    (...args) => keys.get(JSON.stringify(args)),
    (w, p, c, id, digest, packet) =>
      sql.begin(async (t) => {
        await t`set local synchronous_commit=on`;
        await t`set local lock_timeout='1s'`;
        await t`set local statement_timeout='3s'`;
        const [scope] =
          await t`select session_user='p2_hold8_receiver' and current_user=session_user as valid`;
        check(scope?.valid === true);
        const [r] =
          await t`select hold8.commit_event(${w}::uuid,${p}::text,${c}::uuid,${id}::bytea,${digest}::bytea,${packet}::bytea) as state`;
        check(r?.state === "held");
        return r.state;
      }),
  );
};
