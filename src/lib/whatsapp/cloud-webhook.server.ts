import { inlineProcessingAllowed } from "@/lib/migration/write-barrier.server";
import { whatsappHold } from "@/lib/migration/retain.server";
import { verifyMetaSignature } from "./cloud-api.server";

const MAX_BYTES = 4 * 1024 * 1024;
async function readBody(request: Request) {
  const reader = request.body?.getReader();
  if (!reader) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let length = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    length += value.length;
    if (length > MAX_BYTES) {
      await reader.cancel();
      throw new Error("body too large");
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return bytes;
}

/** A connection-specific capability: no payload can choose another tenant. */
export async function handleCloudWebhook(
  request: Request,
  connectionId: string,
): Promise<Response> {
  if (!/^[a-f0-9-]{36}$/i.test(connectionId)) return new Response("not found", { status: 404 });
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { decryptApiKey } = await import("@/lib/ai/provider-resolver.server");
  const admin = supabaseAdmin as any;
  const unavailable = () =>
    new Response("Maintenance", { status: 503, headers: { "Retry-After": "30" } });
  // O controle do processador ocorre depois do diário. Verificar também
  // antes de cada gravação local, inclusive metadados e lotes mistos.
  const localWriteAllowed = async () => {
    try {
      return (await inlineProcessingAllowed(admin)) && !whatsappHold();
    } catch {
      return false;
    }
  };
  const { data: connection, error } = await admin
    .from("wa_cloud_connections")
    .select("*")
    .eq("id", connectionId)
    .maybeSingle();
  if (error) return unavailable();
  if (!connection) return new Response("not found", { status: 404 });
  const secrets = JSON.parse(await decryptApiKey(connection.credentials_ciphertext));
  if (request.method === "GET") {
    const url = new URL(request.url);
    if (
      url.searchParams.get("hub.mode") !== "subscribe" ||
      url.searchParams.get("hub.verify_token") !== secrets.verifyToken
    )
      return new Response("forbidden", { status: 403 });
    const challenge = url.searchParams.get("hub.challenge");
    if (!challenge || challenge.length > 1024)
      return new Response("invalid challenge", { status: 400 });
    const headers = { "Content-Type": "text/plain", "Cache-Control": "no-store" };
    if (!(await localWriteAllowed())) {
      // Não ativar uma conexão nova. Só ecoar uma verificação preexistente.
      if (
        connection.enabled !== true ||
        typeof connection.webhook_verified_at !== "string" ||
        !Number.isFinite(Date.parse(connection.webhook_verified_at))
      )
        return unavailable();
      return new Response(challenge, {
        headers: { ...headers, "X-Webhook-Verification": "previously-verified" },
      });
    }
    const saved = await admin
      .from("wa_cloud_connections")
      .update({ webhook_verified_at: new Date().toISOString() })
      .eq("id", connectionId)
      .eq("workspace_id", connection.workspace_id)
      .select("id,webhook_verified_at")
      .maybeSingle();
    if (
      saved.error !== null ||
      saved.data?.id !== connectionId ||
      typeof saved.data.webhook_verified_at !== "string" ||
      !Number.isFinite(Date.parse(saved.data.webhook_verified_at))
    )
      return unavailable();
    return new Response(challenge, { headers });
  }
  if (request.method !== "POST") return new Response("method not allowed", { status: 405 });
  let bytes: Uint8Array;
  try {
    bytes = await readBody(request);
  } catch {
    return new Response("payload too large", { status: 413 });
  }
  if (
    !(await verifyMetaSignature(
      bytes,
      request.headers.get("x-hub-signature-256"),
      secrets.appSecret,
    ))
  )
    return new Response("invalid signature", { status: 401 });
  let payload: any;
  try {
    payload = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return new Response("invalid payload", { status: 400 });
  }
  if (payload.object !== "whatsapp_business_account" || !Array.isArray(payload.entry))
    return new Response("invalid object", { status: 400 });
  const numbers = await admin
    .from("wa_cloud_numbers")
    .select("phone_number_id,available")
    .eq("connection_id", connectionId)
    .eq("workspace_id", connection.workspace_id);
  if (numbers.error) return new Response("storage error", { status: 500 });
  const allowed = new Map<string, boolean>(
    numbers.data.map((number: any) => [number.phone_number_id, number.available === true]),
  );
  const changes: any[] = [];
  for (const entry of payload.entry) {
    if (entry.id !== connection.waba_id) return new Response("account mismatch", { status: 403 });
    for (const change of entry.changes ?? []) {
      if (change.field !== "messages") continue;
      const numberId = change.value?.metadata?.phone_number_id;
      if (!allowed.has(numberId) || (change.value?.messages?.length && !allowed.get(numberId)))
        return new Response("unknown number", { status: 403 });
      changes.push({ entry, change });
    }
  }
  let capture: boolean;
  try {
    capture = whatsappHold();
  } catch {
    return unavailable();
  }
  if (capture) {
    // Only single-number connections can share one durable envelope.
    if (
      !connection.enabled ||
      numbers.data.length !== 1 ||
      !payload.entry.length ||
      !payload.entry.every(
        (e: any) =>
          Array.isArray(e.changes) &&
          e.changes.length &&
          e.changes.every(
            (c: any) =>
              c.field === "messages" && allowed.get(c.value?.metadata?.phone_number_id) === true,
          ),
      )
    )
      return new Response("Unmapped delivery", { status: 503 });
    const { retain } = await import("@/lib/migration/retain.server");
    const { createHash } = await import("node:crypto");
    const raw = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
    return retain(
      "whatsapp",
      "meta:" + connection.id,
      createHash("sha256").update(bytes).digest("hex"),
      raw,
    );
  }
  if (!(await localWriteAllowed())) return unavailable();
  const received = await admin
    .from("wa_cloud_connections")
    .update({ webhook_received_at: new Date().toISOString() })
    .eq("id", connectionId);
  if (received.error) return new Response("storage error", { status: 500 });
  const { acceptWebhookDelivery } = await import("./webhook-processor.server");
  for (const { entry, change } of changes) {
    for (const kind of ["messages", "statuses"] as const) {
      if (!change.value[kind]?.length) continue;
      const value = {
        ...change.value,
        _verified_workspace_id: connection.workspace_id,
        _verified_connection_id: connectionId,
        messages: kind === "messages" ? change.value.messages : [],
        statuses: kind === "statuses" ? change.value.statuses : [],
      };
      const eventPayload = {
        object: payload.object,
        entry: [{ id: entry.id, changes: [{ field: "messages", value }] }],
      };
      const digest = new Uint8Array(
        await crypto.subtle.digest(
          "SHA-256",
          new TextEncoder().encode(JSON.stringify(eventPayload)),
        ),
      );
      const deliveryId = `cloud:${connectionId}:${Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
      const event = kind === "messages" ? "whatsapp.message" : "whatsapp.status";
      if (!(await localWriteAllowed())) return unavailable();
      const refusal = await acceptWebhookDelivery(
        admin,
        { delivery_id: deliveryId, event, payload: eventPayload },
        async () => !whatsappHold() && (connection.enabled === true || kind === "statuses"),
      );
      if (refusal) return refusal;
    }
  }
  return new Response("ok");
}
