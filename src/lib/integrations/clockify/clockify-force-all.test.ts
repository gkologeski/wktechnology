import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const MIGRATION_PATH = resolve(
  process.cwd(),
  "drizzle/migrations/0527_clockify_force_all_pending_and_backup.sql",
);

describe("0527 clockify_import_force_all_pending security & reversibility", () => {
  const sql = readFileSync(MIGRATION_PATH, "utf8");

  it("keeps clockify_force_overwrite_backup private to service_role with RLS enabled", () => {
    expect(sql).toMatch(/CREATE TABLE IF NOT EXISTS public\.clockify_force_overwrite_backup/);
    expect(sql).toMatch(
      /REVOKE ALL ON public\.clockify_force_overwrite_backup FROM PUBLIC, anon, authenticated;/,
    );
    expect(sql).toMatch(/GRANT ALL ON public\.clockify_force_overwrite_backup TO service_role;/);
    expect(sql).toMatch(
      /ALTER TABLE public\.clockify_force_overwrite_backup ENABLE ROW LEVEL SECURITY;/,
    );
    expect(sql).not.toMatch(/CREATE POLICY/i);
  });

  it("restricts EXECUTE of force and undo routines exclusively to service_role", () => {
    expect(sql).toMatch(
      /REVOKE ALL ON FUNCTION public\.clockify_import_force_all_pending\(uuid, uuid, int\) FROM PUBLIC, anon, authenticated;/,
    );
    expect(sql).toMatch(
      /GRANT EXECUTE ON FUNCTION public\.clockify_import_force_all_pending\(uuid, uuid, int\) TO service_role;/,
    );
    expect(sql).toMatch(
      /REVOKE ALL ON FUNCTION public\.clockify_import_force_undo\(uuid, int\) FROM PUBLIC, anon, authenticated;/,
    );
    expect(sql).toMatch(
      /GRANT EXECUTE ON FUNCTION public\.clockify_import_force_undo\(uuid, int\) TO service_role;/,
    );
  });

  it("scopes app.clockify_force_import strictly inside the routines and guards concurrent runs", () => {
    const turnOffMatches = sql.match(
      /PERFORM set_config\('app\.clockify_force_import', 'off', true\);/g,
    );
    expect(turnOffMatches?.length).toBe(2);
    expect(sql).toMatch(/AND status IN \('queued', 'running'\)/);
    expect(sql).toMatch(/forced_batch_id/);
    expect(sql).toMatch(/entry_before/);
  });
});
