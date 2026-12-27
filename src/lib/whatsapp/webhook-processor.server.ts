import { inlineProcessingAllowed } from "../migration/write-barrier.server";
// A admissão exige uma entrega nova. Status ficam retidos durante a migração.
import { assertCloudInboundEnabled } from "./notification-receipt.server";
import { normalizePhone } from "@/lib/whatsapp/meta-channel.server";
import { identityColumns, resolveInboxIdentity } from "@/lib/inbox/identity-resolution.server";
import { autoAssignInboxConversation } from "@/lib/inbox-auto-assignment.server";
import { ingestInboundForSdr } from "@/lib/prospecting/sdr/ingest.server";
import { inboundBody } from "./inbound-media";
import { storeInboundMedia } from "./inbound-media.server";
import { recordWorkflowWhatsAppReceived } from "@/lib/workflows/whatsapp-inbound.server";

// Tabela whatsapp_webhook_events só entra nos tipos após aceitar o rascunho.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = any;

type EventRow = {
  id: string;
  event: string;
  payload: any;
  attempts: number;
  next_attempt_at: string;
};

class Retry extends Error {}

async function resolveWorkspace(
  admin: Admin,
  contactPhone: string,
  ourPhone: string,
  phoneNumberId?: string | null,
) {
  if (phoneNumberId) {
    const { data: cloud, error: cloudError } = await admin
      .from("wa_cloud_numbers")
      .select("workspace_id")
      .eq("phone_number_id", phoneNumberId)
      .maybeSingle();
    if (cloudError) throw new Retry("Cloud number lookup failed");
    if (cloud?.workspace_id) return { id: null, workspace_id: cloud.workspace_id as string };
    const { data: configured } = await admin
      .from("wa_phone_numbers")
      .select("workspace_id")
      .eq("phone_number_id", phoneNumberId)
      .maybeSingle();
    if (configured?.workspace_id) {
      return { id: null, workspace_id: configured.workspace_id as string };
    }
  }
  const { data: byContact } = await admin
    .from("whatsapp_conversations")
    .select("id, workspace_id, contact_id, lead_id, identity_status")
    .eq("contact_phone", contactPhone)
    .eq("twilio_number", ourPhone)
    .maybeSingle();
  if (byContact?.workspace_id) return byContact;
  const { data: any1 } = await admin
    .from("whatsapp_conversations")
    .select("workspace_id")
    .eq("twilio_number", ourPhone)
    .not("workspace_id", "is", null)
    .order("last_message_at", { ascending: false, nullsFirst: false })
    .limit(1)
    .maybeSingle();
  if (any1?.workspace_id) return { id: null, workspace_id: any1.workspace_id as string };
  const { data: ws } = await admin.from("workspaces").select("id").limit(2);
  if (ws && ws.length === 1) return { id: null, workspace_id: ws[0].id as string };
  return null;
}

async function autoAssignConversation(admin: Admin, workspaceId: string, convId: string) {
  await autoAssignInboxConversation(admin, workspaceId, "whatsapp_conversations", convId);
}

// Sugestão da IA ("saiu da empresa"), idempotente por mensagem; falha não bloqueia o recebimento.
async function suggestCompanyLeftSafe(
  admin: Admin,
  p: { workspaceId: string; conversationId: string; messageId: string; body: string },
) {
  await import("@/lib/inbox/ai-suggestions.server")
    .then((mod) => mod.suggestCompanyLeft(admin, p))
    .catch((e) => console.error("[inbox-ai-suggestion]", (e as Error).message));
}

async function handleMessages(admin: Admin, value: any, webhookId: string): Promise<string | null> {
  await assertCloudInboundEnabled(admin, value);
  const ourPhone = normalizePhone(value?.metadata?.display_phone_number ?? "");
  let workspaceId: string | null = null;
  for (const m of value?.messages ?? []) {
    // Bloqueia a mesma ocorrência inclusive quando o primeiro envelope está
    // retido e ainda não existe projeção comercial. Nunca recupera o seu corpo.
    const prior = await admin
      .from("whatsapp_webhook_events")
      .select("id")
      .neq("id", webhookId)
      .contains("payload", { entry: [{ changes: [{ value: { messages: [{ id: m.id }] } }] }] })
      .limit(1);
    if (prior.error !== null || !Array.isArray(prior.data) || prior.data.length !== 0) return null;
    let duplicateQuery = admin.from("whatsapp_messages").select("id").eq("wa_message_id", m.id);
    if (value._verified_workspace_id)
      duplicateQuery = duplicateQuery.eq("workspace_id", value._verified_workspace_id);
    const { data: dup, error: duplicateError } = await duplicateQuery.maybeSingle();
    if (duplicateError !== null || dup !== null) return null;
    // Celular BR pode chegar sem o 9º dígito: converge para a conversa já existente
    // (com ou sem o dígito), a mais recente, para nunca dividir o histórico.
    const rawFrom = normalizePhone(m.from);
    const { brPhoneVariants } = await import("./phone-variants");
    const { data: variantConv } = await admin
      .from("whatsapp_conversations")
      .select("contact_phone")
      .in("contact_phone", brPhoneVariants(rawFrom))
      .eq("twilio_number", ourPhone)
      .order("last_message_at", { ascending: false, nullsFirst: false })
      .limit(1)
      .maybeSingle();
    const from = (variantConv?.contact_phone as string | undefined) ?? rawFrom;
    const ws = await resolveWorkspace(admin, from, ourPhone, value?.metadata?.phone_number_id);
    if (!ws) throw new Retry("Workspace da conversa não identificado");
    workspaceId = ws.workspace_id;
    const body = inboundBody(m);
    const now = new Date().toISOString();
    // Vínculo atual da conversa, lido sempre (o workspace pode vir do número
    // conectado, sem dados da conversa). Vínculo existente ou manual é preservado.
    const { data: existingConv, error: exErr } = await admin
      .from("whatsapp_conversations")
      .select("contact_id, lead_id, identity_status")
      .eq("contact_phone", from)
      .eq("twilio_number", ourPhone)
      .maybeSingle();
    if (exErr) throw new Retry(exErr.message);
    const hasIdentity =
      !!existingConv?.contact_id ||
      !!existingConv?.lead_id ||
      existingConv?.identity_status === "manual";
    const identity = hasIdentity
      ? null
      : await resolveInboxIdentity({
          supabase: admin,
          workspaceId: ws.workspace_id,
          phone: from,
        });
    const { data: conv, error: cErr } = await admin
      .from("whatsapp_conversations")
      .upsert(
        {
          owner_id: ws.workspace_id,
          workspace_id: ws.workspace_id,
          contact_phone: from,
          twilio_number: ourPhone,
          provider: "meta",
          wa_phone_number_id: value?.metadata?.phone_number_id ?? null,
          last_message_at: now,
          last_inbound_at: now,
          last_message_preview: body.slice(0, 120),
          ...(identity ? identityColumns(identity) : {}),
        },
        { onConflict: "contact_phone,twilio_number" },
      )
      .select("id, assigned_to, origin_campaign_id")
      .single();
    if (cErr) throw new Retry(cErr.message);
    // Conversa sem responsável: distribui pela regra ativa da Central de Distribuição,
    // exceto quando a campanha de origem pediu conversas desatribuídas.
    if (!conv.assigned_to) {
      let keepUnassigned = false;
      if (conv.origin_campaign_id) {
        const { data: oc } = await admin
          .from("whatsapp_campaigns")
          .select("assignment_mode")
          .eq("id", conv.origin_campaign_id)
          .maybeSingle();
        keepUnassigned = oc?.assignment_mode === "unassigned";
      }
      if (!keepUnassigned) await autoAssignConversation(admin, ws.workspace_id, conv.id);
    }
    const media = ["image", "audio", "video", "document", "sticker"].includes(m.type)
      ? m[m.type]
      : null;
    const { data: inserted, error: mErr } = await admin
      .from("whatsapp_messages")
      .insert({
        conversation_id: conv.id,
        owner_id: ws.workspace_id,
        workspace_id: ws.workspace_id,
        direction: "inbound",
        body,
        from_number: from,
        to_number: ourPhone,
        provider: "meta",
        wa_message_id: m.id,
        context_message_id: m.context?.id ?? null,
        media_content_type: media?.mime_type ?? null,
        status: "received",
        raw: { ...m, _cloud_phone_number_id: value?.metadata?.phone_number_id },
      })
      .select("id")
      .single();
    if (mErr) throw new Retry(mErr.message);
    // Persist the business occurrence before acknowledging this webhook. Never
    // run workflow actions inline. A failure requires explicit reconciliation.
    await recordWorkflowWhatsAppReceived(admin, inserted.id, webhookId);
    // Arquivo baixado na hora; falha fica para a recuperação (media_url nulo).
    if (media?.id)
      await storeInboundMedia(admin, {
        id: inserted.id,
        workspace_id: ws.workspace_id,
        raw: { ...m, _cloud_phone_number_id: value?.metadata?.phone_number_id },
      }).catch((e) => console.error("[whatsapp-media]", (e as Error).message));
    await suggestCompanyLeftSafe(admin, {
      workspaceId: ws.workspace_id,
      conversationId: conv.id,
      messageId: inserted.id,
      body,
    });
    await sdrIngest(admin, {
      workspaceId: ws.workspace_id,
      conversationId: conv.id,
      messageId: inserted.id,
      waMessageId: m.id,
      providerPhoneId: value?.metadata?.phone_number_id ?? null,
      body,
    });
  }
  return workspaceId;
}

/** SDR: fila idempotente; falha vira nova tentativa do webhook (chave impede duplicar). */
async function sdrIngest(admin: Admin, p: Parameters<typeof ingestInboundForSdr>[1]) {
  let r: Awaited<ReturnType<typeof ingestInboundForSdr>>;
  try {
    r = await ingestInboundForSdr(admin, p);
  } catch (e) {
    throw new Retry(`SDR: ${(e as Error).message}`);
  }
  // O processamento é acordado pelo banco ao enfileirar (gatilho → rotina do SDR),
  // para o webhook responder em menos de 5 s sem esperar a IA.
  void r;
}

// Durante a contenção, status, duplicatas comerciais e falhas parciais ficam
// retidos. Trate cada mensagem nova de um envelope misto, inclusive descadastros.
async function processEvent(admin: Admin, row: EventRow): Promise<boolean> {
  if (!(await inlineProcessingAllowed(admin))) return false;
  const seen = new Set<string>();
  const workspaces = new Set<string>();
  let review = row.event !== "whatsapp.message";
  if (!review) {
    const entries = row.payload?.entry;
    // A função 0405 só comprova o vínculo de entry[0].changes[0].
    // Guardar o envelope completo se o acionamento abranger mais de um vínculo.
    const changes = Array.isArray(entries) && entries.length === 1 ? entries[0]?.changes : null;
    const change = Array.isArray(changes) && changes.length === 1 ? changes[0] : null;
    const value = change?.value;
    if (
      (change?.field != null && change.field !== "messages") ||
      !Array.isArray(value?.messages) ||
      !value.messages.length
    ) {
      review = true;
    } else {
      if (value.statuses?.length) review = true;
      const repeated = new Set<string>();
      for (const m of value.messages) {
        if (seen.has(m?.id)) repeated.add(m.id);
        if (typeof m?.id === "string") seen.add(m.id);
      }
      for (const m of value.messages) {
        if (typeof m?.id !== "string" || !/^\S{1,512}$/.test(m.id) || repeated.has(m.id)) {
          review = true;
          continue;
        }
        try {
          const ws = await handleMessages(admin, { ...value, messages: [m], statuses: [] }, row.id);
          if (ws) workspaces.add(ws);
          else review = true;
        } catch {
          review = true;
        }
      }
    }
  }
  if (workspaces.size !== 1) review = true;
  const confirmation = await admin
    .from("whatsapp_webhook_events")
    .update(
      review
        ? { next_attempt_at: "infinity", processing_error: "P2_REVIEW_REQUIRED" }
        : {
            processed_at: new Date().toISOString(),
            processing_error: null,
            workspace_id: Array.from(workspaces)[0],
          },
    )
    .eq("id", row.id)
    .eq("attempts", 0)
    .eq("next_attempt_at", "infinity")
    .is("processing_error", null)
    .is("processed_at", null)
    .select("id");
  if (
    confirmation.error !== null ||
    !Array.isArray(confirmation.data) ||
    confirmation.data.length !== 1 ||
    confirmation.data[0]?.id !== row.id
  )
    throw new Error("Event confirmation not available");
  return !review;
}

// Após a leitura por chave única, só reconheça o mesmo evento e conteúdo.
// JSONB não conserva a ordem das propriedades. Arrays preservam ordem.
// Percurso iterativo para não depender da profundidade da pilha.
function sameWebhookJson(stored: unknown, inbound: unknown): boolean {
  const pending: [unknown, unknown][] = [[stored, inbound]];
  while (pending.length) {
    const [left, right] = pending.pop()!;
    if (left === right) continue;
    if (
      left === null ||
      right === null ||
      typeof left !== "object" ||
      typeof right !== "object" ||
      Array.isArray(left) !== Array.isArray(right)
    )
      return false;
    const keys = Object.keys(left);
    if (keys.length !== Object.keys(right).length) return false;
    for (const key of keys) {
      if (!Object.prototype.hasOwnProperty.call(right, key)) return false;
      pending.push([
        (left as Record<string, unknown>)[key],
        (right as Record<string, unknown>)[key],
      ]);
    }
  }
  return true;
}

type Incoming = { delivery_id: string; event: string; payload: unknown };

/** Contenção P2. Apenas quem inseriu uma nova ocorrência pode iniciar os efeitos.
 * Uma leitura de entrega existente nunca habilita consumo, mesmo após falha de resposta.
 * Guardar a chave de entrega e as linhas históricas até a conciliação. */
export async function acceptWebhookDelivery(
  admin: Admin,
  delivery: Incoming,
  processNew: () => Promise<boolean>,
): Promise<Response | null> {
  const unavailable = () => new Response("storage unavailable", { status: 503 });
  const matches = (row: Incoming | null) =>
    row?.delivery_id === delivery.delivery_id &&
    row.event === delivery.event &&
    sameWebhookJson(row.payload, delivery.payload);
  try {
    // Conter já no INSERT, inclusive se a resposta se perder antes da verificação.
    const { delivery_id, event, payload } = delivery;
    const { data, error } = await admin
      .from("whatsapp_webhook_events")
      .upsert(
        { delivery_id, event, payload, next_attempt_at: "infinity" },
        { onConflict: "delivery_id", ignoreDuplicates: true },
      )
      .select(
        "id,delivery_id,event,payload,attempts,processed_at,processing_error,received_at,next_attempt_at",
      );
    if (error !== null || !Array.isArray(data) || data.length > 1) return unavailable();
    if (data.length === 0) {
      // ON CONFLICT DO NOTHING. Compare após o commit concorrente, sem reabrir a fila.
      const existing = await admin
        .from("whatsapp_webhook_events")
        .select("delivery_id,event,payload")
        .eq("delivery_id", delivery.delivery_id)
        .maybeSingle();
      return existing.error === null && matches(existing.data) ? null : unavailable();
    }
    const fresh = data[0];
    if (!matches(fresh) || typeof fresh.id !== "string" || !fresh.id) return unavailable();
    if (fresh.next_attempt_at !== "infinity") return unavailable();
    // Nunca habilitar o agendamento. Só a própria criação pode usar este caminho.
    if (
      fresh.processed_at === null &&
      fresh.processing_error === null &&
      fresh.attempts === 0 &&
      typeof fresh.received_at === "string" &&
      Number.isFinite(Date.parse(fresh.received_at)) &&
      (await processNew()) === true
    )
      await processEvent(admin, fresh);
    // Apenas recebimento durável. Falhas posteriores ficam para conciliação explícita.
    return null;
  } catch {
    return unavailable();
  }
}
