import { expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { readProjectExport } from "./export.server";
const ws = "10000000-0000-4000-8000-000000000001";
function fixture(denied?: string) {
  const q: any = {};
  for (const name of ["select", "eq", "in", "order"]) q[name] = vi.fn(() => q);
  q.then = (resolve: any) => Promise.resolve({ data: [{ id: ws }], error: null }).then(resolve);
  const from = vi.fn(() => q);
  const rpc = vi.fn(async () =>
    denied ? { data: null, error: { message: denied } } : { data: ws, error: null },
  );
  return { db: { from, rpc } as unknown as SupabaseClient, from, rpc, q };
}
it("export allows authorized caller with explicit safe projection and row RLS", async () => {
  const h = fixture();
  await expect(readProjectExport(h.db, "projects", [ws])).resolves.toEqual([{ id: ws }]);
  expect(h.rpc).toHaveBeenCalledWith("work_area_authorize", {
    r: "techprojects.projects",
    a: "export",
    i: null,
  });
  expect(h.q.eq).toHaveBeenCalledWith("workspace_id", ws);
  expect(h.q.in).toHaveBeenCalledWith("id", [ws]);
  expect(h.q.select.mock.calls[0][0]).not.toMatch(/planned_cost|cost_rate|bill_rate|\*/);
});
it("export denies missing key before any table read", async () => {
  const h = fixture("missing key");
  await expect(readProjectExport(h.db, "projects", [ws])).rejects.toThrow("missing key");
  expect(h.from).not.toHaveBeenCalled();
});
it("export denies explicit deny before any table read", async () => {
  const h = fixture("explicit deny");
  await expect(readProjectExport(h.db, "projects", [ws])).rejects.toThrow("explicit deny");
  expect(h.from).not.toHaveBeenCalled();
});
it("export denies foreign workspace before any table read", async () => {
  const h = fixture("foreign workspace");
  await expect(readProjectExport(h.db, "tasks", [ws])).rejects.toThrow("foreign workspace");
  expect(h.from).not.toHaveBeenCalled();
});
it("export denies inactive member before any table read", async () => {
  const h = fixture("inactive member");
  await expect(readProjectExport(h.db, "tasks", [ws])).rejects.toThrow("inactive member");
  expect(h.from).not.toHaveBeenCalled();
});
it("task export never reads contracts or supplier financial values", async () => {
  const h = fixture();
  await readProjectExport(h.db, "tasks", [ws]);
  expect(h.from).toHaveBeenCalledExactlyOnceWith("project_tasks");
  expect(h.q.select.mock.calls[0][0]).not.toMatch(/cost|bill|contract|\*/);
});
