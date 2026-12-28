import { captureOnly96, confirm96 } from "@/lib/migration/maintenance96.server";
import {
  createHash,
  createCipheriv,
  randomBytes,
  randomUUID,
  createHmac,
  timingSafeEqual,
} from "node:crypto";
import { z } from "zod";

export function whatsappHold(now = Date.now()) {
  if (captureOnly96()) return true;
  const setting = process.env.P2_WA_WINDOW_MS;
  if (!setting) return false;
  if (!/^\d{13}:\d{13}$/.test(setting)) throw Error("Invalid hold window");
  const [start, end] = setting.split(":").map(Number);
  if (end <= start || end - start > 3600000) throw Error("Invalid hold duration");
  return start <= now && now < end;
}

const key = z
  .string()
  .regex(/^[0-9a-f]{64}$/)
  .transform((s) => Buffer.from(s, "hex"));
const provider = z.enum(["payments", "forsign", "whatsapp", "unipile"]);
const config = z
  .object({
    endpoint: z.string().url(),
    routes: z
      .array(
        z
          .object({
            provider,
            resource: z.string().min(1),
            workspace: z.string().uuid(),
            channel: z.string().uuid(),
            encryption: key,
            authentication: key,
          })
          .strict(),
      )
      .min(1),
  })
  .strict();
const digest = (s: string) => createHash("sha256").update(s).digest("hex");
function resolveScope(p: z.infer<typeof provider>, resource: string) {
  const { endpoint, routes } = config.parse(JSON.parse(process.env.P2_HOLD_CONFIG ?? ""));
  const u = new URL(endpoint);
  if (
    u.origin !== "https://techerp-hold8.wk-technology.workers.dev" ||
    u.pathname !== "/private/hold8/v1" ||
    u.username ||
    u.password ||
    u.search ||
    u.hash
  )
    throw Error("Invalid receiver");
  const matches = routes.filter((r) => r.provider === p && r.resource === resource);
  if (matches.length !== 1) throw Error("Unknown or ambiguous scope");
  const r = matches[0];
  if (p === "whatsapp" && resource.startsWith("meta:") && resource !== "meta:" + r.channel)
    throw Error("Wrong Meta channel");
  if (p === "payments" && !["live","sandbox"].some(mode => resource === mode + ":" + r.workspace))
    throw Error("Wrong payment scope");
  if ((p === "forsign" && r.workspace !== resource) || r.encryption.equals(r.authentication))
    throw Error("Invalid scope");
  if (
    routes.some(
      (other) =>
        other !== r &&
        (other.workspace !== r.workspace || other.channel !== r.channel || other.provider !== p) &&
        (other.authentication.equals(r.authentication) || other.encryption.equals(r.encryption)),
    )
  )
    throw Error("Shared key");
  return { ...r, endpoint: u.href };
}
// Only after the provider signature has passed. No local fallback or inline effects.
export async function retain(
  p: z.infer<typeof provider>,
  resource: string,
  delivery: unknown,
  raw: string,
) {
  const fail = () => new Response("Retention unavailable", { status: 503 });
  try {
    if (
      (!captureOnly96() && !(p === "whatsapp" && whatsappHold())) ||
      typeof delivery !== "string" ||
      !delivery.trim() ||
      !raw ||
      Buffer.byteLength(raw) > 4000000
    )
      return fail();
    const { endpoint, workspace, channel, encryption, authentication } = resolveScope(p, resource);
    const id = digest(delivery),
      hash = digest(raw),
      nonce = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", encryption, nonce);
    cipher.setAAD(Buffer.from(JSON.stringify([workspace, p, channel, id, hash])));
    const packet = Buffer.concat([
      nonce,
      cipher.update(raw, "utf8"),
      cipher.final(),
      cipher.getAuthTag(),
    ]);
    const body = JSON.stringify([
      workspace,
      p,
      channel,
      Date.now(),
      randomUUID(),
      id,
      hash,
      packet.toString("base64"),
    ]);
    const mac = (label: string) =>
      createHmac("sha256", authentication)
        .update(label + "\n")
        .update(body)
        .digest("hex");
    const response = await fetch(endpoint, {
      method: "POST",
      body,
      headers: { "content-type": "application/json", "x-hold-mac": mac("request") },
      redirect: "manual",
      signal: AbortSignal.timeout(6000),
    });
    const receipt = response.headers.get("x-hold-receipt");
    if (
      response.status !== 204 ||
      !receipt ||
      !/^[0-9a-f]{64}$/.test(receipt) ||
      !timingSafeEqual(Buffer.from(receipt), Buffer.from(mac("held")))
    )
      return fail();
    confirm96();
    return new Response("ok", { status: 200 });
  } catch {
    return fail();
  }
}

// Provider signature must already be verified. Never put a connection token in a URL.
export async function retainAccount98(account: string | null, state: string | null, raw: string) {
  try {
    const selectors = [
      ...(account ? ["account:" + digest(account)] : []),
      ...(state ? ["state:" + digest(state)] : []),
    ];
    if (!selectors.length) throw Error();
    const scopes = selectors.map(key => resolveScope("unipile", key));
    const first = scopes[0];
    if (scopes.some(r => r.channel !== first.channel || r.workspace !== first.workspace ||
      !r.authentication.equals(first.authentication) || !r.encryption.equals(first.encryption))) throw Error();
    return retain("unipile", selectors[0], raw, raw);
  } catch {
    return new Response(null, {status: 503});
  }
}

export async function proof100(batch:string) {
  const {routes}=config.parse(JSON.parse(process.env.P2_HOLD_CONFIG ?? ""));
  const keys=new Set(routes.map(r=>r.channel));
  if (routes.length!==9 || keys.size!==8 || !captureOnly96()) throw Error();
  for (const r of routes) resolveScope(r.provider,r.resource);
  for (const r of routes) {
    if (!keys.delete(r.channel)) continue;
    const id="synthetic-noncommercial-"+digest(batch+r.channel);
    const res=await retain(r.provider,r.resource,id,JSON.stringify({synthetic:true,do_not_process:true,id}));
    if(res.status!==200) throw Error();
  }
  return new Response(null,{status:204,headers:{"Cache-Control":"no-store"}});
}
