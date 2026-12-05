import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import { workRpc } from "@/lib/access-control/work-core.server";
import { createTaskComment } from "./project-task-comments.functions";

vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    const builder = {
      middleware: () => builder,
      inputValidator: () => builder,
      handler: (fn: unknown) => fn,
    };
    return builder;
  },
}));
vi.mock("@/lib/access-control/work-permission.middleware", () => ({
  requireWorkPermission: vi.fn(),
}));
vi.mock("@/lib/active-workspace.server", () => ({
  resolveActiveWorkspace: vi.fn().mockResolvedValue("workspace-a"),
}));

function rpcClient(result: { data: unknown; error: { message: string } | null }) {
  const rpc = vi.fn().mockResolvedValue(result);
  return { client: { rpc } as unknown as SupabaseClient, rpc };
}

it("task comment create permits an authorized active actor", async () => {
  const { client, rpc } = rpcClient({ data: true, error: null });
  await expect(
    workRpc(client, "work_area_authorize", {
      r: "techprojects.task_comments",
      a: "create",
      i: null,
    }),
  ).resolves.toBe(true);
  expect(rpc).toHaveBeenCalledWith("work_area_authorize", {
    r: "techprojects.task_comments",
    a: "create",
    i: null,
  });
});

it("task comment create rejects missing permission", async () => {
  const { client } = rpcClient({ data: null, error: { message: "missing permission" } });
  await expect(
    workRpc(client, "work_area_authorize", {
      r: "techprojects.task_comments",
      a: "create",
      i: null,
    }),
  ).rejects.toThrow("missing permission");
});

it("task comment create rejects explicit deny", async () => {
  const { client } = rpcClient({ data: null, error: { message: "explicit deny" } });
  await expect(
    workRpc(client, "work_area_authorize", {
      r: "techprojects.task_comments",
      a: "create",
      i: null,
    }),
  ).rejects.toThrow("explicit deny");
});

it("task comment create rejects a foreign workspace", async () => {
  const { client } = rpcClient({ data: null, error: { message: "foreign workspace" } });
  await expect(
    workRpc(client, "work_area_authorize", {
      r: "techprojects.task_comments",
      a: "create",
      i: null,
    }),
  ).rejects.toThrow("foreign workspace");
});

it("task comment create rejects inactive membership", async () => {
  const { client } = rpcClient({ data: null, error: { message: "inactive membership" } });
  await expect(
    workRpc(client, "work_area_authorize", {
      r: "techprojects.task_comments",
      a: "create",
      i: null,
    }),
  ).rejects.toThrow("inactive membership");
});

it("creates a comment as the authenticated user in the active workspace", async () => {
  const row = {
    id: "comment-a",
    task_id: "task-a",
    author_id: "user-a",
    body: "Primeiro comentário",
    created_at: "2026-12-05T12:00:00Z",
    updated_at: "2026-12-05T12:00:00Z",
  };
  const single = vi.fn().mockResolvedValue({ data: row, error: null });
  const select = vi.fn().mockReturnValue({ single });
  const insert = vi.fn().mockReturnValue({ select });
  const supabase = { from: vi.fn().mockReturnValue({ insert }) };
  const handler = createTaskComment as unknown as (input: {
    data: { taskId: string; body: string };
    context: { supabase: typeof supabase; userId: string };
  }) => Promise<typeof row>;

  await expect(
    handler({
      data: { taskId: "task-a", body: "Primeiro comentário" },
      context: { supabase, userId: "user-a" },
    }),
  ).resolves.toEqual(row);
  expect(insert).toHaveBeenCalledWith({
    workspace_id: "workspace-a",
    task_id: "task-a",
    author_id: "user-a",
    body: "Primeiro comentário",
  });
});
