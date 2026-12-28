import { it, vi, expect, beforeEach } from "vitest";
import { setPersonPhoto } from "./person-photo.functions";
const t = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn() }));
vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: {} }));
vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => ({
    middleware: () => ({
      inputValidator: () => ({
        handler:
          (fn: any) =>
          ({ data }: any) =>
            fn({ data, context: { supabase: t } }),
      }),
    }),
  }),
}));
const id = "00000000-0000-4000-8000-000000000001";
const run = () => setPersonPhoto({ data: { id, entity: "contact", dataUrl: null } });
beforeEach(() => {
  vi.resetAllMocks();
  const q = {
    select: () => q,
    eq: () => q,
    maybeSingle: async () => ({ data: { id, workspace_id: "wk" } }),
    update: () => q,
    data: [{ id }],
  };
  t.from.mockReturnValue(q);
});
it("photo permits authorized removal", async () => {
  t.rpc.mockResolvedValue({ data: true });
  expect(await run()).toMatchObject({ ok: true, path: null });
  expect(t.rpc).toHaveBeenCalledWith("sales_record_access", { t: "contacts", i: id, a: "update" });
});
it("photo fails on missing permission", async () => {
  t.rpc.mockResolvedValue({ data: null });
  await expect(run()).rejects.toThrow("não autorizada");
  expect(t.from).not.toHaveBeenCalled();
});
it("photo rejects explicit deny", async () => {
  t.rpc.mockResolvedValue({ data: false });
  await expect(run()).rejects.toThrow("não autorizada");
  expect(t.from).not.toHaveBeenCalled();
});
it("photo rejects foreign workspace", async () => {
  t.rpc.mockResolvedValue({ data: true });
  t.from.mockReturnValueOnce({
    select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null }) }) }),
  });
  await expect(run()).rejects.toThrow("não encontrado");
  expect(t.from).toHaveBeenCalledOnce();
});
it("photo rejects inactive member", async () => {
  t.rpc.mockResolvedValue({ data: false, error: { message: "inactive" } });
  await expect(run()).rejects.toThrow("não autorizada");
  expect(t.from).not.toHaveBeenCalled();
});
