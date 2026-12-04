import { describe, expect, it, vi } from "vitest";
import { DELETE_DENIED_MESSAGE, deleteByIdGuarded, deleteWhereGuarded } from "./delete-guarded";

function makeMockClient(result: { data: unknown; error: unknown }) {
  const select = vi.fn().mockResolvedValue(result);
  const match = vi.fn(() => ({ select }));
  const eq = vi.fn(() => ({ select }));
  const del = vi.fn(() => ({ match, eq }));
  const from = vi.fn(() => ({ delete: del }));
  return { client: { from }, from, del, match, eq, select };
}

describe("delete-guarded", () => {
  it("uses custom returningColumn on composite-key tables without id", async () => {
    const mock = makeMockClient({ data: [{ user_id: "u-1" }], error: null });

    await deleteWhereGuarded(
      mock.client,
      "workspace_members",
      { workspace_id: "ws-1", user_id: "u-1" },
      "Membro não encontrado neste workspace.",
      "user_id",
    );

    expect(mock.from).toHaveBeenCalledWith("workspace_members");
    expect(mock.match).toHaveBeenCalledWith({ workspace_id: "ws-1", user_id: "u-1" });
    expect(mock.select).toHaveBeenCalledWith("user_id");
  });

  it("defaults returningColumn to id when omitted", async () => {
    const mock = makeMockClient({ data: [{ id: "row-1" }], error: null });

    await deleteWhereGuarded(mock.client, "ats_scorecards", { id: "row-1", workspace_id: "ws-1" });

    expect(mock.select).toHaveBeenCalledWith("id");
  });

  it("wraps plain PostgrestError objects into Error instances with readable messages", async () => {
    const fkMock = makeMockClient({
      data: null,
      error: { code: "23503", message: "update or delete violates foreign key constraint" },
    });
    await expect(
      deleteWhereGuarded(
        fkMock.client,
        "workspace_members",
        { workspace_id: "ws-1", user_id: "u-1" },
        "msg",
        "user_id",
      ),
    ).rejects.toThrow(
      "Não é possível excluir este registro porque existem outros dados vinculados a ele.",
    );

    const permMock = makeMockClient({
      data: null,
      error: { code: "42501", message: "permission denied" },
    });
    await expect(deleteByIdGuarded(permMock.client, "leads", "lead-1")).rejects.toThrow(
      DELETE_DENIED_MESSAGE,
    );

    const otherMock = makeMockClient({
      data: null,
      error: { code: "42703", message: "column workspace_members.id does not exist" },
    });
    const caught = await deleteWhereGuarded(
      otherMock.client,
      "workspace_members",
      { workspace_id: "ws-1" },
      "msg",
      "id",
    ).catch((err: unknown) => err);
    expect(caught).toBeInstanceOf(Error);
    expect((caught as Error).message).toBe("column workspace_members.id does not exist");

    const emptyMock = makeMockClient({ data: null, error: {} });
    await expect(deleteByIdGuarded(emptyMock.client, "leads", "lead-1")).rejects.toThrow(
      "Não foi possível excluir o registro.",
    );
  });

  it("throws deniedMessage when 0 rows are affected", async () => {
    const mock = makeMockClient({ data: [], error: null });

    await expect(
      deleteWhereGuarded(
        mock.client,
        "workspace_members",
        { workspace_id: "ws-1", user_id: "u-1" },
        "Membro não encontrado neste workspace.",
        "user_id",
      ),
    ).rejects.toThrow("Membro não encontrado neste workspace.");
  });
});
