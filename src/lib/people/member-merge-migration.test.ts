import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const readMigration = (name: string) =>
  readFileSync(resolve(process.cwd(), "drizzle/migrations", name), "utf8");

const M0531 = readMigration("0531_workspace_member_merge_and_backup.sql");
const M0532 = readMigration("0532_workspace_member_merge_origin_fix.sql");
const M0533 = readMigration("0533_workspace_member_merge_undo_cast_fix.sql");
const M0534 = readMigration("0534_workspace_member_merge_undo_active_transfer.sql");

describe("workspace member merge migrations (0531–0534)", () => {
  it("keeps backup table and merge/undo RPCs strictly service_role-only with RLS enabled", () => {
    expect(M0531).toContain(
      "REVOKE ALL ON public.workspace_member_merge_backup FROM PUBLIC, anon, authenticated;",
    );
    expect(M0531).toContain("GRANT ALL ON public.workspace_member_merge_backup TO service_role;");
    expect(M0531).toContain(
      "ALTER TABLE public.workspace_member_merge_backup ENABLE ROW LEVEL SECURITY;",
    );
    expect(M0531).toContain(
      "REVOKE ALL ON FUNCTION public.workspace_member_merge_apply(uuid, uuid, uuid, uuid, uuid, text, boolean) FROM PUBLIC, anon, authenticated;",
    );
    expect(M0531).toContain(
      "REVOKE ALL ON FUNCTION public.workspace_member_merge_undo(uuid, uuid, text) FROM PUBLIC, anon, authenticated;",
    );
    expect(M0532).toContain("FROM PUBLIC, anon, authenticated;");
    expect(M0533).toContain("FROM PUBLIC, anon, authenticated;");
    expect(M0534).toContain("FROM PUBLIC, anon, authenticated;");
  });

  it("blocks authenticated/anon in workspace_member_merge_row_only and resets the GUC flag", () => {
    expect(M0531).toContain("current_user NOT IN ('authenticated', 'anon')");
    expect(M0531).toContain("app.workspace_member_merge");
    expect(M0531).toContain("PERFORM set_config('app.workspace_member_merge', 'off', true);");
  });

  it("rejects active secondary accounts, distinct linked people, governed engagements and billed entries", () => {
    expect(M0531).toContain("IF v_sec.status <> 'inactive' THEN");
    expect(M0531).toContain("Ambas as contas possuem pessoas distintas vinculadas no TechPeople.");
    expect(M0531).toContain("Conta secundária ligada a contratação governada ativa.");
    expect(M0531).toContain("Conta secundária possui apontamento em medição ou conta a pagar.");
    expect(M0531).toContain(
      "Conta canônica ativa não pode receber pessoa desligada/arquivada sem autorização explícita.",
    );
  });

  it("uses canonical manual origin and bigint cast plus active-transfer reversal in undo", () => {
    expect(M0532).toContain("replace(def_apply, '''member_merge''', '''manual''')");
    expect(M0533).toContain("::bigint");
    expect(M0534).toContain("member_person_private.operations");
  });
});
