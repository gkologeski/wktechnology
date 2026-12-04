import { afterEach, beforeEach, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  from: vi.fn(),
  sequence: vi.fn(),
  followup: vi.fn(),
  meeting: vi.fn(),
  inbox: vi.fn(),
}));
vi.mock("@tanstack/react-router", () => ({ createFileRoute: () => (options: unknown) => options }));
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: { from: h.from } }));
vi.mock("@/lib/prospecting/sequences/voice.server", () => ({
  handleSequenceVoiceEvent: h.sequence,
}));
vi.mock("@/lib/prospecting-call-followup.server", () => ({ sendCallFollowup: h.followup }));
vi.mock("@/lib/prospecting/calls/voice-booking.server", () => ({ sendMeetingWhatsApp: h.meeting }));
vi.mock("@/lib/prospecting/calls/call-inbox.server", () => ({ recordCallInInbox: h.inbox }));
import { Route } from "@/routes/api/public/hooks/vapi";

type Row = Record<string, unknown>;
let attempts: Row[], activities: Row[], campaign: Row;

// A small stateful query double executes the route's actual compare-and-set
// predicates; duplicates cannot win a terminal update twice.
function query(table: string) {
  let operation = "select",
    values: Row = {},
    countOnly = false;
  const filters: Array<(row: Row) => boolean> = [];
  const run = () => {
    const rows =
      table === "prospecting_call_attempts"
        ? attempts
        : table === "activities"
          ? activities
          : [campaign];
    const matching = rows.filter((row) => filters.every((f) => f(row)));
    if (operation === "insert") {
      rows.push(values);
      return { data: values, error: null };
    }
    if (operation === "update") matching.forEach((row) => Object.assign(row, values));
    return { data: countOnly ? null : matching, count: matching.length, error: null };
  };
  const chain = {
    select: (_columns?: string, options?: { count?: string; head?: boolean }) => {
      countOnly = !!options?.head;
      return chain;
    },
    update: (data: Row) => {
      operation = "update";
      values = data;
      return chain;
    },
    insert: (data: Row) => {
      operation = "insert";
      values = data;
      return chain;
    },
    eq: (key: string, value: unknown) => {
      filters.push((row) => row[key] === value);
      return chain;
    },
    in: (key: string, value: unknown[]) => {
      filters.push((row) => value.includes(row[key]));
      return chain;
    },
    maybeSingle: async () => {
      const result = run();
      return {
        ...result,
        data: Array.isArray(result.data) ? (result.data[0] ?? null) : result.data,
      };
    },
    then: (resolve: (value: unknown) => unknown, reject?: (error: unknown) => unknown) =>
      Promise.resolve(run()).then(resolve, reject),
  };
  return chain;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("VAPI_WEBHOOK_SECRET", "synthetic-secret");
  h.sequence.mockResolvedValue(false);
  h.followup.mockResolvedValue(undefined);
  h.meeting.mockResolvedValue(undefined);
  h.inbox.mockResolvedValue(undefined);
  h.from.mockImplementation(query);
  attempts = [
    {
      id: "attempt-1",
      vapi_call_id: "provider-call",
      workspace_id: "actual-workspace",
      owner_id: "actor",
      campaign_id: "campaign",
      lead_id: "lead",
      contact_id: null,
      status: "in_progress",
      attempt_number: 1,
    },
  ];
  activities = [];
  campaign = { id: "campaign", status: "running", max_attempts: 3, retry_interval_minutes: 240 };
});
afterEach(() => vi.unstubAllEnvs());

const final = (
  transcript = "AI: Olá.\nUser: Pode falar, sou eu.",
  reason = "customer-ended-call",
) => ({
  type: "end-of-call-report",
  endedReason: reason,
  call: { id: "provider-call", metadata: { workspace_id: "untrusted-workspace" } },
  artifact: { transcript, recordingUrl: "https://example.test/fake-audio.wav" },
  analysis: { summary: "Resumo sintético da ligação.", successEvaluation: "true" },
});
const receive = (message: Row, secret = "synthetic-secret") =>
  (
    Route as unknown as {
      server: { handlers: { POST: (arg: { request: Request }) => Promise<Response> } };
    }
  ).server.handlers.POST({
    request: new Request("https://example.test/api/public/hooks/vapi", {
      method: "POST",
      headers: { "x-vapi-secret": secret },
      body: JSON.stringify({ message }),
    }),
  });

it("rejects unauthenticated callbacks before any sequence or attempt write", async () => {
  expect((await receive(final(), "wrong-secret")).status).toBe(401);
  expect(h.sequence).not.toHaveBeenCalled();
  expect(h.from).not.toHaveBeenCalled();
});
it("keeps ended status provisional even with a hangup reason and startedAt", async () => {
  expect(
    (
      await receive({
        type: "status-update",
        status: "ended",
        endedReason: "assistant-ended-call",
        startedAt: new Date().toISOString(),
        call: { id: "provider-call" },
      })
    ).status,
  ).toBe(200);
  expect(attempts[0].status).toBe("in_progress");
  expect(h.from).not.toHaveBeenCalled();
  expect(h.followup).not.toHaveBeenCalled();
});
it("settles a human final report once and ignores duplicate reports and late progress", async () => {
  await receive({
    type: "status-update",
    status: "ended",
    endedReason: "customer-ended-call",
    call: { id: "provider-call" },
  });
  await Promise.all([receive(final()), receive(final())]);
  await receive({ type: "status-update", status: "ringing", call: { id: "provider-call" } });
  expect(attempts[0]).toMatchObject({
    status: "completed",
    transcript: final().artifact.transcript,
  });
  expect(String(attempts[0].summary)).toContain("[Atendimento: humano; humano: sim; triagem: não]");
  expect(activities).toHaveLength(1);
  expect(activities[0].workspace_id).toBe("actual-workspace");
  expect(h.inbox).toHaveBeenCalledOnce();
  expect(h.followup).toHaveBeenCalledOnce();
  expect(h.meeting).toHaveBeenCalledOnce();
  expect(campaign.status).toBe("done");
});
it.each([
  ["User: Pessoa está disponível.\nAI: Nosso software pode ajudar.", "triagem automática"],
  [
    "User: Ver se esta pessoa está disponível.\nUser: Deixe outra mensagem após o sinal.",
    "caixa postal",
  ],
  ["User: A pessoa disse: não tenho interesse por agora.", "triagem automática"],
  ["User: Para falar com vendas, digite 1.", "URA"],
])(
  "records machine outcome without human credit, retry or campaign resume: %s",
  async (transcript, label) => {
    await receive(final(transcript, "assistant-ended-call"));
    expect(attempts).toHaveLength(1);
    expect(attempts[0].status).toBe("no_answer");
    expect(attempts[0].success_evaluation).toBe("false");
    expect(String(attempts[0].summary)).toContain(`[Atendimento: ${label}; humano: não;`);
    expect(campaign.status).toBe("paused");
  },
);
it("does not invent a conversation or retry for an unknown outcome", async () => {
  await receive(final("AI: Nosso serviço pode ajudar sua empresa.", "silence-timed-out"));
  expect(attempts).toHaveLength(1);
  expect(attempts[0].status).toBe("failed");
  expect(String(attempts[0].summary)).toContain("Atendimento: desconhecido");
});
it.each([
  "User: Não tenho interesse, obrigado.",
  "User: A pessoa disse não tem interesse por agora. Se quiser deixe uma mensagem após o sinal.",
  "User: Não liguem mais.",
])("does not send a WhatsApp followup after an express refusal: %s", async (transcript) => {
  await receive(final(transcript));
  expect(h.followup).not.toHaveBeenCalled();
  expect(attempts).toHaveLength(1);
});
it("preserves configured followup when a human only asks for time", async () => {
  await receive(final("User: Não posso falar agora, estou em reunião."));
  expect(h.followup).toHaveBeenCalledOnce();
  expect(attempts[0].status).toBe("completed");
});
it.each([
  "pipeline-error-twilio-failed-to-connect-call",
  "twilio-failed-to-connect-call",
  "vonage-failed-to-connect-call",
  "call.start.error-subscription-insufficient-credits",
  "call.start.error-get-transport",
  "call-start-error-neither-assistant-nor-server-set",
  "call.in-progress.error-vapifault-transport-never-connected",
  "call.in-progress.error-providerfault-transport-never-connected",
  "call.in-progress.error-sip-outbound-call-failed-to-connect",
])(
  "settles unequivocal preconnection failure %s without a report, once and without human credit",
  async (reason) => {
    const message = {
      type: "status-update",
      status: "ended",
      endedReason: reason,
      call: { id: "provider-call" },
      analysis: { summary: "[Atendimento: humano; humano: sim; triagem: não]" },
    };
    await receive(message);
    await receive(message);
    expect(attempts[0].status).toBe("failed");
    expect(String(attempts[0].summary)).toContain("[Atendimento: falha; humano: não;");
    expect(attempts).toHaveLength(2);
    expect(activities).toHaveLength(1);
  },
);
it.each([
  "pipeline-error-openai-llm-failed",
  "call.in-progress.error-pipeline-ws-model-connection-failed",
  "call.in-progress.error-vapifault-transport-connected-but-call-not-active",
  "call.in-progress.error-vapifault-call-started-but-connection-to-transport-missing",
])("does not finalize %s from a generic postconnection error status", async (reason) => {
  await receive({
    type: "status-update",
    status: "ended",
    endedReason: reason,
    call: { id: "provider-call" },
  });
  expect(attempts[0].status).toBe("in_progress");
  expect(attempts).toHaveLength(1);
  expect(activities).toHaveLength(0);
  expect(h.followup).not.toHaveBeenCalled();
});
it.each(["customer-did-not-answer", "customer-busy", "canceled"])(
  "keeps %s status provisional and preserves a later voicemail report's artifacts",
  async (reason) => {
    await receive({
      type: "status-update",
      status: "ended",
      endedReason: reason,
      call: { id: "provider-call", startedAt: new Date().toISOString() },
    });
    expect(attempts[0].status).toBe("in_progress");
    const report = final(
      "User: Esta pessoa não está disponível. Deixe uma mensagem após o sinal.",
      reason,
    );
    await receive(report);
    expect(attempts[0]).toMatchObject({
      status: "no_answer",
      transcript: report.artifact.transcript,
      recording_url: report.artifact.recordingUrl,
    });
    expect(String(attempts[0].summary)).toContain("Atendimento: caixa postal");
    expect(activities).toHaveLength(1);
  },
);
it("preserves retries for explicit connection failure only while the campaign is running", async () => {
  await receive(final("", "pipeline-error-twilio-failed-to-connect-call"));
  expect(attempts).toHaveLength(2);
  expect(attempts[1]).toMatchObject({
    status: "queued",
    workspace_id: "actual-workspace",
    attempt_number: 2,
  });
  expect(campaign.status).toBe("running");
});
it.each(["paused", "done", "canceled"])(
  "never resumes or adds retries to a %s campaign",
  async (status) => {
    campaign.status = status;
    await receive(final("", "pipeline-error-twilio-failed-to-connect-call"));
    expect(attempts).toHaveLength(1);
    expect(campaign.status).toBe(status);
  },
);
it("does not regress in-progress calls to queued or ringing", async () => {
  for (const status of ["queued", "ringing"])
    await receive({ type: "status-update", status, call: { id: "provider-call" } });
  expect(attempts[0].status).toBe("in_progress");
});
it("does not rewrite terminal history or project unknown call IDs", async () => {
  attempts[0].status = "completed";
  attempts[0].summary = "Historical summary";
  await receive(final("User: Deixe uma mensagem após o sinal."));
  await receive({ ...final(), call: { id: "unrecognized-provider-call" } });
  expect(attempts[0].summary).toBe("Historical summary");
  expect(activities).toHaveLength(0);
  expect(h.followup).not.toHaveBeenCalled();
});
