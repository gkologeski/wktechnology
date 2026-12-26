import { it, expect } from "vitest";
import { readFileSync } from "node:fs";

const ddl = readFileSync("drizzle/migrations/0580_migration_p2_table_write_fence.sql", "utf8");

it("installs the table write fence disabled with no deadline", () => {
  expect(ddl).toContain("INSERT INTO migration_private.p2_fence VALUES(true,NULL,NULL);");
  expect(ddl).toContain("IF f.until_at > pg_catalog.clock_timestamp() THEN");
  expect(ddl).not.toMatch(/UPDATE\s+migration_private\.p2_fence/i);
});

it("excludes clients from the fence table and the guard function", () => {
  expect(ddl).toContain(
    "REVOKE ALL ON migration_private.p2_fence FROM PUBLIC,anon,authenticated,service_role;",
  );
  expect(ddl).toContain(
    "REVOKE ALL ON FUNCTION migration_private.p2_guard() FROM PUBLIC,anon,authenticated,service_role;",
  );
  expect(ddl).not.toMatch(/\bGRANT\b/i);
  expect(ddl).not.toMatch(/ALTER\s+(TABLE|FUNCTION|ROLE|POLICY|DEFAULT)/i);
});

it("refuses every write statement kind while the fence is active", () => {
  expect(ddl).toContain(
    "CREATE TRIGGER p2_final_guard BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON %s FOR EACH STATEMENT EXECUTE FUNCTION migration_private.p2_guard()",
  );
  expect(ddl).toContain("RAISE EXCEPTION 'maintenance' USING ERRCODE='55000';");
  expect(ddl).toContain("SECURITY DEFINER SET search_path=''");
  expect(ddl).toContain("SELECT * INTO STRICT f FROM migration_private.p2_fence FOR SHARE;");
});

it("binds the installation to the exact inventory of own tables only", () => {
  expect(ddl).toContain(
    "WHERE n=619 AND parts=0 AND signature='61c56a18bb483ddf772686b68da7a2cc43525cbe2b0aa4ff69373f0e4cf4c126') THEN RAISE EXCEPTION 'inventory mismatch'",
  );
  expect(ddl).toContain("IF NOT pg_has_role(r.relowner,'USAGE') THEN RAISE EXCEPTION");
  expect(ddl.match(/nspname in \('public','techerp_api'\)/gi)).toHaveLength(2);
  expect(ddl).not.toMatch(/\b(auth|storage|realtime|vault|cron)\./i);
});

it("caps activation at five minutes, requires a version and keeps one atomic unit", () => {
  expect(ddl).toContain(
    "CHECK (until_at IS NULL OR (barrier_version IS NOT NULL AND until_at <= clock_timestamp()+interval '5 minutes'))",
  );
  expect(ddl).toContain("singleton boolean PRIMARY KEY CHECK(singleton)");
  expect(ddl.startsWith("SET LOCAL lock_timeout='1s';")).toBe(true);
  expect(ddl).not.toMatch(/^\s*(BEGIN|COMMIT|ROLLBACK)\s*;/im);
});
