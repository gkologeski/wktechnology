import { it, expect } from "vitest";
import { readFileSync } from "node:fs";

const ddl = readFileSync("drizzle/migrations/0581_handoff_observe_source.sql", "utf8");

it("0581 installs the origin as primary without starting observation", () => {
  expect(ddl).toContain("'source',0,'primary',0,pg_current_xact_id()");
  expect(ddl).toContain("INSERT INTO techerp_watch26.control VALUES(true,NULL,least(");
  expect(ddl).not.toMatch(/(?:SELECT|PERFORM)\s+techerp_handoff26\.step\(/i);
});

it("0581 excludes API identities from both private schemas", () => {
  for (const schema of ["techerp_handoff26", "techerp_watch26"]) {
    for (const target of ["SCHEMA", "ALL FUNCTIONS IN SCHEMA", "ALL TABLES IN SCHEMA"]) {
      expect(ddl.replaceAll(", ", ",")).toContain(
        `REVOKE ALL ON ${target} ${schema} FROM PUBLIC,anon,authenticated,service_role;`,
      );
    }
  }
  expect(ddl).not.toMatch(/^\s*GRANT\s/im);
});

it("0581 gates every statement under the phase lock", () => {
  expect(ddl).toContain("WHERE singleton FOR SHARE;");
  expect(ddl).toContain("IF p NOT IN ('prepared','primary') THEN");
  expect(ddl).toContain("RAISE EXCEPTION 'maintenance write closed'");
  expect(ddl).toContain("BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON %s FOR EACH STATEMENT");
  expect(ddl).toContain("ENABLE ALWAYS TRIGGER a00_techerp_handoff26");
});

it("0581 rejects another inventory or a stale run", () => {
  expect(ddl).toContain(
    "IF n<>650 OR s IS DISTINCT FROM '87c6c575594e401d525dadf7e724b95c3e574fe8348ac0dfa0257889bed772c8'",
  );
  expect(ddl).toContain("IF t<>n THEN RAISE EXCEPTION 'guard drift'");
  expect(ddl).toContain(
    "IF run IS DISTINCT FROM a.pair OR local_stamp IS DISTINCT FROM a.stamp OR expected IS DISTINCT FROM a.seq",
  );
  expect(ddl).toContain("RAISE EXCEPTION 'stale or missing evidence'");
});

it("0581 refuses stopped or inactive observation and bounds sampling", () => {
  expect(ddl).toContain("IF ctl.stopped IS NOT NULL THEN RETURN -1");
  expect(ddl).toContain("IF ctl.started_at IS NULL OR ctl.started_at>stamp THEN RETURN -2");
  expect(ddl).toContain("IF clock_timestamp()>=ctl.end_at THEN stop_reason:='end'");
  expect(ddl).toContain("ELSIF sz>16777216 THEN stop_reason:='size'");
});
