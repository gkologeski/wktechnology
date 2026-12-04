import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const MIGRATION_PATH = resolve(
  process.cwd(),
  "drizzle/migrations/0528_jibble_force_return_and_backup.sql",
);

describe("0528 jibble_force_return_apply/undo security & reversibility", () => {
  const sql = readFileSync(MIGRATION_PATH, "utf8");

  it("keeps jibble_force_return_backup private to service_role with RLS enabled", () => {
    expect(sql).toMatch(/CREATE TABLE IF NOT EXISTS public\.jibble_force_return_backup/);
    expect(sql).toMatch(
      /REVOKE ALL ON public\.jibble_force_return_backup FROM PUBLIC, anon, authenticated;/,
    );
    expect(sql).toMatch(/GRANT ALL ON public\.jibble_force_return_backup TO service_role;/);
    expect(sql).toMatch(
      /ALTER TABLE public\.jibble_force_return_backup ENABLE ROW LEVEL SECURITY;/,
    );
    expect(sql).not.toMatch(/CREATE POLICY/i);
  });

  it("restricts EXECUTE of apply and undo routines exclusively to service_role", () => {
    expect(sql).toMatch(
      /REVOKE ALL ON FUNCTION public\.jibble_force_return_apply\(uuid, uuid, timestamptz, uuid, int\) FROM PUBLIC, anon, authenticated;/,
    );
    expect(sql).toMatch(
      /GRANT EXECUTE ON FUNCTION public\.jibble_force_return_apply\(uuid, uuid, timestamptz, uuid, int\) TO service_role;/,
    );
    expect(sql).toMatch(
      /REVOKE ALL ON FUNCTION public\.jibble_force_return_undo\(uuid, uuid, int\) FROM PUBLIC, anon, authenticated;/,
    );
    expect(sql).toMatch(
      /GRANT EXECUTE ON FUNCTION public\.jibble_force_return_undo\(uuid, uuid, int\) TO service_role;/,
    );
  });

  it("scopes workflow/import flags inside both routines and blocks concurrent Jibble runs", () => {
    expect(
      sql.match(/PERFORM set_config\('app\.project_time_workflow', 'off', true\);/g)?.length,
    ).toBe(2);
    expect(sql.match(/PERFORM set_config\('app\.clockify_import', 'off', true\);/g)?.length).toBe(
      2,
    );
    expect(
      sql.match(/PERFORM set_config\('app\.clockify_force_import', 'off', true\);/g)?.length,
    ).toBe(2);
    expect(sql).toMatch(/AND r\.status IN \('queued', 'running'\)/);
  });

  it("respects closed periods, never invents projects, and preserves edited entries on undo", () => {
    expect(sql).toMatch(/project_time_closed_period_for/);
    expect(sql).toMatch(/project_measurement_lines/);
    expect(sql).toMatch(/hiring_payable_source_claims/);
    expect(sql).toMatch(/'no_project'/);
    expect(sql).toMatch(/open_interval_zero_duration/);
    expect(sql).toMatch(/duration_without_position/);
    expect(sql).toMatch(/v_te\.revision IS DISTINCT FROM b\.entry_revision_after/);
    expect(sql).toMatch(/'skipped_edited'/);
  });
});
