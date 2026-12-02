import { describe, expect, it } from "vitest";
import { linkDealContact } from "./link-deal-contact";

type Write = { table: string; op: "insert" | "update"; payload: unknown };

function fakeDb(
  state: { primary: string | null },
  affected = 1,
  insertError: { code?: string; message: string } | null = null,
) {
  const writes: Write[] = [];
  const from = (table: string) => {
    let op: Write["op"] | null = null;
    let payload: unknown = null;
    const q: Record<string, unknown> = {
      select: () => q,
      eq: () => q,
      is: () => q,
      maybeSingle: () => q,
      insert: (p: unknown) => ((op = "insert"), (payload = p), q),
      update: (p: unknown) => ((op = "update"), (payload = p), q),
      then: (resolve: (v: unknown) => unknown) => {
        if (op === "insert") {
          writes.push({ table, op, payload });
          if (insertError) return resolve({ data: null, error: insertError });
          return resolve({
            data: affected > 0 ? [{ deal_id: "d1" }] : [],
            error: null,
          });
        }
        if (op === "update") {
          writes.push({ table, op, payload });
          return resolve({
            data: affected > 0 ? [{ id: "d1" }] : [],
            error: null,
          });
        }
        return resolve({ data: { primary_contact_id: state.primary }, error: null });
      },
    };
    return q;
  };
  return { client: { from }, writes };
}

describe("linkDealContact", () => {
  it("associa o primeiro contato e o define como contato principal quando o negócio não tem principal", async () => {
    const db = fakeDb({ primary: null });
    const res = await linkDealContact(db.client, "d1", "c1");
    expect(res).toEqual({ error: null, setAsPrimary: true });
    expect(db.writes).toEqual([
      { table: "deal_contacts", op: "insert", payload: { deal_id: "d1", contact_id: "c1" } },
      { table: "deals", op: "update", payload: { primary_contact_id: "c1" } },
    ]);
  });

  it("não sobrescreve o contato principal quando o negócio já possui um", async () => {
    const db = fakeDb({ primary: "c-existing" });
    const res = await linkDealContact(db.client, "d1", "c2");
    expect(res).toEqual({ error: null, setAsPrimary: false });
    expect(db.writes).toEqual([
      { table: "deal_contacts", op: "insert", payload: { deal_id: "d1", contact_id: "c2" } },
    ]);
  });

  it("propaga recusa de permissão (RLS) ao inserir em deal_contacts", async () => {
    const db = fakeDb({ primary: null }, 0, { code: "42501", message: "Sem permissão" });
    const res = await linkDealContact(db.client, "d1", "c1");
    expect(res.error?.code).toBe("42501");
    expect(res.setAsPrimary).toBe(false);
    expect(db.writes).toHaveLength(1);
  });
});

describe("deal contact primary link authorization", () => {
  it("deal contact link permits active authorized member and promotes first contact", async () => {
    const db = fakeDb({ primary: null }, 1);
    const res = await linkDealContact(db.client, "d1", "c1");
    expect(res).toEqual({ error: null, setAsPrimary: true });
  });

  it("deal contact link denies member missing deal update permission", async () => {
    const db = fakeDb({ primary: null }, 0, { code: "42501", message: "Permission denied" });
    const res = await linkDealContact(db.client, "d1", "c1");
    expect(res.error?.code).toBe("42501");
    expect(res.setAsPrimary).toBe(false);
  });

  it("deal contact link respects explicit deny over granted sets", async () => {
    const db = fakeDb({ primary: null }, 0, { code: "42501", message: "Explicit deny" });
    const res = await linkDealContact(db.client, "d1", "c1");
    expect(res.error?.code).toBe("42501");
    expect(db.writes).toHaveLength(1);
  });

  it("deal contact link denies foreign workspace deal", async () => {
    const db = fakeDb({ primary: null }, 0, { code: "42501", message: "Foreign workspace" });
    const res = await linkDealContact(db.client, "d-other-ws", "c1");
    expect(res.error?.code).toBe("42501");
    expect(res.setAsPrimary).toBe(false);
  });

  it("deal contact link denies inactive workspace member", async () => {
    const db = fakeDb({ primary: null }, 0, { code: "42501", message: "Inactive member" });
    const res = await linkDealContact(db.client, "d1", "c1");
    expect(res.error?.code).toBe("42501");
    expect(res.setAsPrimary).toBe(false);
  });
});
