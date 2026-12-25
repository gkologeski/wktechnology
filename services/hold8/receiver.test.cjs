const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createHandler } = require("./receiver.cjs");
const { randomBytes, randomUUID, createHmac } = require("node:crypto");
for (const mode of ["accepted", "wrong principal", "commit failed", "tampered"]) {
  test(mode, async () => {
    const workspace = randomUUID(),
      channel = randomUUID(),
      provider = "payments",
      authentication = randomBytes(32).toString("hex");
    const body = JSON.stringify([
      workspace,
      provider,
      channel,
      Date.now(),
      randomUUID(),
      ...Array.from({ length: 2 }, () => randomBytes(32).toString("hex")),
      randomBytes(48).toString("base64"),
    ]);
    const mac = (label) =>
      createHmac("sha256", Buffer.from(authentication, "hex"))
        .update(label + "\n" + body)
        .digest("hex");
    let writes = 0;
    const sql = {
      begin: async (fn) => {
        const result = await fn(async ([s]) => {
          if (s.startsWith("select session_user")) return [{ valid: mode !== "wrong principal" }];
          if (s.startsWith("select hold8.commit_event")) {
            writes++;
            return [{ state: "held" }];
          }
        });
        if (mode === "commit failed") throw Error("lost");
        return result;
      },
    };
    const handle = createHandler(sql, [{ workspace, channel, provider, authentication }]);
    const r = await handle(
      new Request("https://fixture.invalid/private/hold8/v1", {
        method: "POST",
        body,
        headers: {
          "content-type": "application/json",
          "x-hold-mac": mac(mode === "tampered" ? "wrong" : "request"),
        },
      }),
    );
    assert.equal(r.status, mode === "accepted" ? 204 : 503);
    assert.equal(r.headers.get("x-hold-receipt"), mode === "accepted" ? mac("held") : null);
    assert.equal(writes, ["accepted", "commit failed"].includes(mode) ? 1 : 0);
  });
}
