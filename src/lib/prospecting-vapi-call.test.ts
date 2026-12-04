import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { startVapiCall } from "./prospecting-vapi-call.server";

const access = vi.hoisted(() => ({ area: vi.fn(), record: vi.fn(), worker: vi.fn() }));
const service = vi.hoisted(() => ({ current: null as unknown }));
vi.mock("@/lib/access-control/sales-core.server", () => ({
  assertSalesArea: access.area,
  assertSalesRecord: access.record,
}));
vi.mock("@/lib/access-control/sales-worker.server", () => ({ assertSalesWorker: access.worker }));
vi.mock("@/integrations/supabase/client.server", () => ({
  get supabaseAdmin() {
    return service.current;
  },
}));
vi.mock("@/lib/runtime-config.server", () => ({
  publicAppOrigin: () => "https://erp.example.test",
}));

function fixture(booking = false) {
  const ids = {
    workspace: crypto.randomUUID(),
    target: crypto.randomUUID(),
    script: crypto.randomUUID(),
    campaign: crypto.randomUUID(),
    phone: crypto.randomUUID(),
  };
  const snapshots: Record<string, unknown>[] = [];
  const rows: Record<string, unknown> = {
    leads: {
      id: ids.target,
      first_name: "Joice",
      last_name: "Silva",
      phone: "+5511987654321",
      company_name: "Empresa de teste",
    },
    prospecting_scripts: {
      id: ids.script,
      first_message: "Olá {{lead.name}}, podemos conversar?",
      system_prompt: "Oferecer suporte de TI à {{lead.company}}.",
      allow_booking: booking,
    },
    voice_agent_settings: { vapi_phone_number_id: ids.phone, llm_model: "gpt-4o-mini" },
    prospecting_campaigns: {
      workspace_id: ids.workspace,
      status: "running",
      meeting_assignment_mode: "auto",
    },
  };
  const from = vi.fn((table: string) => {
    const q = {
      select: vi.fn(() => q),
      eq: vi.fn(() => q),
      update: vi.fn((value: Record<string, unknown>) => {
        snapshots.push(value);
        return q;
      }),
      single: vi.fn(async () => ({ data: rows[table] ?? null, error: null })),
      maybeSingle: vi.fn(async () => ({ data: rows[table] ?? null, error: null })),
      then: (resolve: (value: unknown) => unknown) =>
        Promise.resolve({ data: rows[table] ?? null, error: null }).then(resolve),
    };
    return q;
  });
  const caller = { from } as unknown as SupabaseClient;
  service.current = caller;
  return {
    ids,
    caller,
    from,
    snapshots,
    opts: {
      workspaceId: ids.workspace,
      caller,
      leadId: ids.target,
      scriptId: ids.script,
      attemptId: crypto.randomUUID(),
      ...(booking ? { campaignId: ids.campaign } : {}),
    },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  access.area.mockResolvedValue(undefined);
  access.record.mockResolvedValue(undefined);
  access.worker.mockResolvedValue(undefined);
  vi.stubEnv("VAPI_API_KEY", "test-key-only");
  vi.stubEnv("VAPI_WEBHOOK_SECRET", "test-webhook-only");
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({ id: crypto.randomUUID() })),
  );
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("voice call screening request", () => {
  it("allowed caller sends a listening assistant with contextual silent voicemail handling", async () => {
    const h = fixture();
    expect((await startVapiCall(h.opts)).ok).toBe(true);
    expect(access.area).toHaveBeenCalledWith(h.caller, "techsales.prospecting_voice", "create");
    expect(access.record).toHaveBeenCalledWith(h.caller, "leads", h.ids.target, "view");
    const payload = JSON.parse(vi.mocked(fetch).mock.calls[0][1]!.body as string);
    expect(payload.customer.number).toBe("+5511987654321");
    expect(payload.assistant).toMatchObject({
      firstMessageMode: "assistant-waits-for-user",
      silenceTimeoutSeconds: 60,
      voicemailDetection: "off",
      voicemailMessage: "",
    });
    expect(payload.assistant).not.toHaveProperty("firstMessage");
    expect(payload.assistant).not.toHaveProperty("messagePlan");
    expect(payload.assistant.model.messages[0].content).toContain("Olá Joice, podemos conversar?");
    expect(payload.assistant.model.tools).toEqual([
      expect.objectContaining({
        type: "endCall",
        messages: [{ type: "request-start", content: "" }],
      }),
    ]);
    expect(JSON.stringify(h.snapshots)).not.toContain("test-webhook-only");
    expect(JSON.stringify(h.snapshots)).not.toContain("test-key-only");
  });
  it("keeps screening and authorized booking tools together without leaking the webhook secret", async () => {
    const h = fixture(true);
    expect((await startVapiCall(h.opts)).ok).toBe(true);
    const payload = JSON.parse(vi.mocked(fetch).mock.calls[0][1]!.body as string);
    expect(payload.assistant.model.tools.map((x: { type: string }) => x.type)).toEqual([
      "endCall",
      "function",
      "function",
    ]);
    expect(payload.assistant.model.tools[0].messages).toEqual([
      { type: "request-start", content: "" },
    ]);
    expect(JSON.stringify(h.snapshots)).not.toContain("test-webhook-only");
  });
  it.each(["missing_permission", "explicit_deny", "foreign_workspace", "inactive_member"])(
    "blocks %s before sending a screening-capable call",
    async (reason) => {
      const h = fixture();
      access.area.mockRejectedValueOnce(new Error(reason));
      expect((await startVapiCall(h.opts)).ok).toBe(false);
      expect(fetch).not.toHaveBeenCalled();
      expect(h.from).not.toHaveBeenCalled();
    },
  );
});
