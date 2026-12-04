import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { newDefinition } from "./draft";
import {
  prepareSequenceVoice,
  handleSequenceVoiceEvent,
  reconcileSequenceVoice,
} from "./voice.server";
import type { RuntimeContext } from "./worker.server";
import { voiceScreeningTools } from "../calls/voice-conversation-rules";
vi.mock("@/lib/runtime-config.server", () => ({
  publicAppOrigin: () => "https://erp.example.test",
}));
const uuid = () => crypto.randomUUID();
const TEST_PHONE = "+12025550123";
function fixture(failure?: string) {
  const cfg = {
    sourceKey: uuid(),
    script: {
      id: uuid(),
      name: "Voice",
      firstMessage: "Olá {{lead.name}}",
      prompt: "WK {{lead.company}}",
      voiceId: "voice",
      voiceProvider: "elevenlabs",
    },
    model: "gpt-4o-mini",
    maxDurationSeconds: 600,
    language: "pt-BR",
  };
  const ctx: RuntimeContext = {
    run: {
      id: uuid(),
      workspace_id: uuid(),
      owner_id: uuid(),
      cursor: 0,
      state: "active",
      lease_token: uuid(),
      previous_at: null,
    },
    definition: newDefinition(),
    person: { entity: "contact", id: uuid() },
    source: { email: null, phones: [TEST_PHONE] },
    signals: {
      optedOut: false,
      replied: false,
      previousReplied: false,
      meetingBooked: false,
      callAnswered: false,
    },
  };
  const rpc = vi.fn(
    async (name: string): Promise<{ data: unknown; error: null | { message: string } }> => ({
      data: name === "prospecting_sequence_voice_access" ? structuredClone(cfg) : true,
      error: failure ? { message: failure } : null,
    }),
  );
  const admin = { rpc } as unknown as SupabaseClient;
  const effect = {
    id: uuid(),
    token: uuid(),
    sourceKey: cfg.sourceKey,
    source: structuredClone(ctx.source),
  };
  return { cfg, ctx, rpc, admin, effect };
}
beforeEach(() => {
  vi.stubEnv("VAPI_API_KEY", "fake-only");
  vi.stubEnv("VAPI_WEBHOOK_SECRET", "fake-webhook");
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({ id: uuid() })),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
it("voice allowed actor reserves exact sender and persists receipt before activity", async () => {
  const h = fixture(),
    send = await prepareSequenceVoice(h.admin, h.ctx);
  const result = await send(h.effect);
  expect(result).toMatchObject({ committed: true });
  expect(fetch).toHaveBeenCalledOnce();
  expect(fetch).toHaveBeenCalledWith(
    "https://api.vapi.ai/call",
    expect.objectContaining({ redirect: "manual", signal: expect.any(AbortSignal) }),
  );
  const body = JSON.parse(vi.mocked(fetch).mock.calls[0][1]!.body as string);
  expect(body.customer.number).toBe(TEST_PHONE);
  expect(body.assistant).toMatchObject({
    firstMessageMode: "assistant-waits-for-user",
    silenceTimeoutSeconds: 60,
    voicemailDetection: "off",
  });
  expect(body.assistant).not.toHaveProperty("firstMessage");
  expect(body.assistant).not.toHaveProperty("messagePlan");
  expect(body.assistant).not.toHaveProperty("endCallFunctionEnabled");
  expect(body.assistant.model.tools).toEqual(voiceScreeningTools());
  expect(body.metadata.techerpSequenceEffect).toBe(h.effect.id);
  expect(h.rpc.mock.calls.map(([name]) => name)).toEqual([
    "prospecting_sequence_voice_access",
    "prospecting_sequence_voice_access",
    "prospecting_sequence_receipt_store",
    "prospecting_sequence_delivery_commit",
  ]);
  expect(JSON.stringify(h.rpc.mock.calls)).not.toContain("fake-webhook");
});
it("voice rejects missing_permission before credentials or transport", async () => {
  const h = fixture("missing_permission");
  await expect(prepareSequenceVoice(h.admin, h.ctx)).rejects.toThrow("missing_permission");
  expect(fetch).not.toHaveBeenCalled();
});
it("voice rejects explicit_deny before credentials or transport", async () => {
  const h = fixture("explicit_deny");
  await expect(prepareSequenceVoice(h.admin, h.ctx)).rejects.toThrow("explicit_deny");
  expect(fetch).not.toHaveBeenCalled();
});
it("voice rejects foreign_workspace before credentials or transport", async () => {
  const h = fixture("foreign_workspace");
  await expect(prepareSequenceVoice(h.admin, h.ctx)).rejects.toThrow("foreign_workspace");
  expect(fetch).not.toHaveBeenCalled();
});
it("voice rejects inactive_member before credentials or transport", async () => {
  const h = fixture("inactive_member");
  await expect(prepareSequenceVoice(h.admin, h.ctx)).rejects.toThrow("inactive_member");
  expect(fetch).not.toHaveBeenCalled();
});
it("voice rechecks source and configuration after reservation without sending", async () => {
  const h = fixture(),
    send = await prepareSequenceVoice(h.admin, h.ctx);
  h.cfg.sourceKey = uuid();
  await expect(send(h.effect)).rejects.toThrow("sender_changed_before_send");
  expect(fetch).not.toHaveBeenCalled();
});
it("voice never retries an unknown provider result", async () => {
  const h = fixture(),
    send = await prepareSequenceVoice(h.admin, h.ctx);
  vi.mocked(fetch).mockRejectedValueOnce(new Error("timeout"));
  await expect(send(h.effect)).rejects.toThrow("timeout");
  expect(fetch).toHaveBeenCalledOnce();
  expect(h.rpc.mock.calls.some(([n]) => n === "prospecting_sequence_receipt_store")).toBe(false);
});
it("voice preserves a durable receipt if the activity projection fails", async () => {
  const h = fixture(),
    original = h.rpc.getMockImplementation()!;
  h.rpc.mockImplementation(async (name) =>
    name === "prospecting_sequence_delivery_commit"
      ? { data: null, error: { message: "projection" } }
      : original(name),
  );
  const result = await (await prepareSequenceVoice(h.admin, h.ctx))(h.effect);
  expect(result).toMatchObject({ projectionPending: true, committed: true });
  expect(fetch).toHaveBeenCalledOnce();
});
it("voice callback ignores legacy calls and records only verified sequence identities", async () => {
  const h = fixture();
  expect(await handleSequenceVoiceEvent(h.admin, { call: { id: uuid() } })).toBe(false);
  expect(h.rpc).not.toHaveBeenCalled();
  const call = {
    id: uuid(),
    phoneNumberId: h.cfg.sourceKey,
    customer: { number: "+5548991104003" },
    metadata: { techerpSequenceEffect: h.effect.id },
    startedAt: new Date().toISOString(),
  };
  expect(
    await handleSequenceVoiceEvent(h.admin, {
      type: "end-of-call-report",
      endedReason: "customer-ended-call",
      artifact: { transcript: "AI: Olá.\nUser: Sim, sou eu, pode falar." },
      call,
    }),
  ).toBe(true);
  expect(h.rpc).toHaveBeenCalledWith(
    "prospecting_sequence_voice_event",
    expect.objectContaining({ p_effect: h.effect.id, p_terminal: true, p_outcome: "answered" }),
  );
});
it("assistant hangup and startedAt without human evidence stay unknown and never count answered", async () => {
  const h = fixture();
  await handleSequenceVoiceEvent(h.admin, {
    type: "end-of-call-report",
    endedReason: "assistant-ended-call",
    startedAt: new Date().toISOString(),
    call: {
      id: uuid(),
      phoneNumberId: h.cfg.sourceKey,
      customer: { number: "+5548991104003" },
      metadata: { techerpSequenceEffect: h.effect.id },
    },
  });
  expect(h.rpc).toHaveBeenCalledWith(
    "prospecting_sequence_voice_event",
    expect.objectContaining({ p_terminal: true, p_outcome: "failed" }),
  );
});
it("call that never connected stays failed", async () => {
  const h = fixture();
  await handleSequenceVoiceEvent(h.admin, {
    type: "end-of-call-report",
    endedReason: "pipeline-error-twilio-failed-to-connect-call",
    call: {
      id: uuid(),
      phoneNumberId: h.cfg.sourceKey,
      customer: { number: "+5548991104003" },
      metadata: { techerpSequenceEffect: h.effect.id },
    },
  });
  expect(h.rpc).toHaveBeenCalledWith(
    "prospecting_sequence_voice_event",
    expect.objectContaining({ p_terminal: true, p_outcome: "failed" }),
  );
});
it("ambiguous ended status waits for the actual final call report", async () => {
  const h = fixture();
  await handleSequenceVoiceEvent(h.admin, {
    type: "status-update",
    status: "ended",
    endedReason: "customer-ended-call",
    call: {
      id: uuid(),
      phoneNumberId: h.cfg.sourceKey,
      customer: { number: "+5548991104003" },
      metadata: { techerpSequenceEffect: h.effect.id },
    },
  });
  expect(h.rpc).toHaveBeenCalledWith(
    "prospecting_sequence_voice_event",
    expect.objectContaining({ p_terminal: false, p_outcome: null }),
  );
});

it.each([
  ["User: Pessoa está disponível.\nAI: Nosso software pode ajudar.", "no_answer"],
  [
    "User: Ver se esta pessoa está disponível.\nUser: Deixe uma mensagem após o sinal.",
    "no_answer",
  ],
  ["User: A pessoa disse não tenho interesse por agora.", "no_answer"],
  ["User: Para falar com vendas, digite 1.", "no_answer"],
  ["AI: Sim, sou eu, pode falar.", "failed"],
])(
  "sequence final report classifies remote evidence conservatively: %s",
  async (transcript, outcome) => {
    const h = fixture();
    await handleSequenceVoiceEvent(h.admin, {
      type: "end-of-call-report",
      endedReason: "customer-ended-call",
      artifact: { transcript },
      call: {
        id: uuid(),
        phoneNumberId: h.cfg.sourceKey,
        customer: { number: "+5548991104003" },
        metadata: { techerpSequenceEffect: h.effect.id },
      },
    });
    expect(h.rpc).toHaveBeenCalledWith(
      "prospecting_sequence_voice_event",
      expect.objectContaining({
        p_terminal: true,
        p_outcome: outcome,
      }),
    );
  },
);

it("sequence status-ended stays provisional before a human final report", async () => {
  const h = fixture();
  const call = {
    id: uuid(),
    phoneNumberId: h.cfg.sourceKey,
    customer: { number: "+5548991104003" },
    metadata: { techerpSequenceEffect: h.effect.id },
    startedAt: new Date().toISOString(),
  };
  await handleSequenceVoiceEvent(h.admin, {
    type: "status-update",
    status: "ended",
    endedReason: "assistant-ended-call",
    call,
  });
  await handleSequenceVoiceEvent(h.admin, {
    type: "end-of-call-report",
    endedReason: "assistant-ended-call",
    artifact: {
      messages: [
        { role: "assistant", message: "Olá" },
        { role: "user", message: "Pode falar, sou eu." },
      ],
    },
    call,
  });
  expect(h.rpc.mock.calls).toEqual([
    [
      "prospecting_sequence_voice_event",
      expect.objectContaining({ p_terminal: false, p_outcome: null }),
    ],
    [
      "prospecting_sequence_voice_event",
      expect.objectContaining({ p_terminal: true, p_outcome: "answered" }),
    ],
  ]);
});

it("voice reconciliation only reads known accepted call IDs and never posts a call", async () => {
  const h = fixture(),
    id = uuid(),
    original = h.rpc.getMockImplementation()!;
  h.rpc.mockImplementation(async (name) =>
    name === "prospecting_sequence_voice_pending"
      ? { data: [{ effect_id: h.effect.id, call_id: id }], error: null }
      : original(name),
  );
  vi.mocked(fetch).mockResolvedValueOnce(
    Response.json({
      id,
      status: "ended",
      endedReason: "customer-did-not-answer",
      analysis: { summary: "A ligação terminou sem resposta da pessoa." },
      phoneNumberId: h.cfg.sourceKey,
      customer: { number: "+5548991104003" },
      metadata: { techerpSequenceEffect: h.effect.id },
    }),
  );
  expect(await reconcileSequenceVoice(h.admin)).toEqual({ checked: 1, failed: 0 });
  expect(fetch).toHaveBeenCalledWith(
    `https://api.vapi.ai/call/${id}`,
    expect.objectContaining({ redirect: "manual" }),
  );
  expect(vi.mocked(fetch).mock.calls[0][1]?.method).toBeUndefined();
  expect(h.rpc).toHaveBeenCalledWith(
    "prospecting_sequence_voice_event",
    expect.objectContaining({ p_outcome: "no_answer", p_terminal: true }),
  );
});
it("voice reconciliation refuses a returned call for another effect", async () => {
  const h = fixture(),
    id = uuid(),
    original = h.rpc.getMockImplementation()!;
  h.rpc.mockImplementation(async (name) =>
    name === "prospecting_sequence_voice_pending"
      ? { data: [{ effect_id: h.effect.id, call_id: id }], error: null }
      : original(name),
  );
  vi.mocked(fetch).mockResolvedValueOnce(
    Response.json({ id, metadata: { techerpSequenceEffect: uuid() } }),
  );
  expect(await reconcileSequenceVoice(h.admin)).toEqual({ checked: 0, failed: 1 });
  expect(h.rpc.mock.calls.some(([n]) => n === "prospecting_sequence_voice_event")).toBe(false);
});
it("voice recovery waits when an ended call has no final artifacts or analysis", async () => {
  const h = fixture(),
    id = uuid(),
    original = h.rpc.getMockImplementation()!;
  h.rpc.mockImplementation(async (name) =>
    name === "prospecting_sequence_voice_pending"
      ? { data: [{ effect_id: h.effect.id, call_id: id }], error: null }
      : original(name),
  );
  vi.mocked(fetch).mockResolvedValueOnce(
    Response.json({
      id,
      status: "ended",
      endedReason: "customer-ended-call",
      phoneNumberId: h.cfg.sourceKey,
      customer: { number: "+5548991104003" },
      metadata: { techerpSequenceEffect: h.effect.id },
    }),
  );
  await reconcileSequenceVoice(h.admin);
  expect(h.rpc).toHaveBeenCalledWith(
    "prospecting_sequence_voice_event",
    expect.objectContaining({
      p_terminal: false,
      p_outcome: null,
    }),
  );
});
it("voice recovery preserves full remote speech and analysis instead of using the end reason", async () => {
  const h = fixture(),
    id = uuid(),
    original = h.rpc.getMockImplementation()!;
  h.rpc.mockImplementation(async (name) =>
    name === "prospecting_sequence_voice_pending"
      ? { data: [{ effect_id: h.effect.id, call_id: id }], error: null }
      : original(name),
  );
  vi.mocked(fetch).mockResolvedValueOnce(
    Response.json({
      id,
      status: "ended",
      endedReason: "customer-ended-call",
      phoneNumberId: h.cfg.sourceKey,
      customer: { number: "+5548991104003" },
      metadata: { techerpSequenceEffect: h.effect.id },
      transcript: "User: Gostaria de conhecer melhor esse serviço.",
      analysis: { structuredData: { callOutcome: "human", humanSpoke: true } },
    }),
  );
  await reconcileSequenceVoice(h.admin);
  expect(h.rpc).toHaveBeenCalledWith(
    "prospecting_sequence_voice_event",
    expect.objectContaining({
      p_terminal: true,
      p_outcome: "answered",
    }),
  );
});
it.each([
  "pipeline-error-twilio-failed-to-connect-call",
  "twilio-failed-to-connect-call",
  "call.start.error-get-transport",
  "call.in-progress.error-providerfault-transport-never-connected",
])(
  "sequence accepts documented preconnection failure %s even without a final report",
  async (reason) => {
    const h = fixture();
    await handleSequenceVoiceEvent(h.admin, {
      type: "status-update",
      status: "ended",
      endedReason: reason,
      call: {
        id: uuid(),
        phoneNumberId: h.cfg.sourceKey,
        customer: { number: "+5548991104003" },
        metadata: { techerpSequenceEffect: h.effect.id },
      },
    });
    expect(h.rpc).toHaveBeenCalledWith(
      "prospecting_sequence_voice_event",
      expect.objectContaining({
        p_terminal: true,
        p_outcome: "failed",
      }),
    );
  },
);
