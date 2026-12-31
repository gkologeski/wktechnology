import { it, expect } from "vitest";
import { readFileSync } from "node:fs";
const ddl = readFileSync("drizzle/migrations/0579_proof_local_private_install.sql", "utf8").replace(
  /--.*$/gm,
  "",
);
it("installs only the dedicated nonlogin owner", () => {
  expect(ddl).toContain("CREATE ROLE proof_owner NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS");
  expect(ddl).toContain("REVOKE proof_owner FROM CURRENT_USER;");
});
it("excludes clients from private schema", () => {
  expect(ddl).toContain(
    "REVOKE ALL ON SCHEMA proof_local FROM PUBLIC,anon,authenticated,service_role;",
  );
  expect(ddl).not.toMatch(/GRANT .* TO (PUBLIC|anon|authenticated|service_role)\b/i);
});
it("revokes all eight private entrypoints", () => {
  const functions = ddl.match(/(?<=CREATE FUNCTION )proof_local\.\w+\([^)]*\)/g) ?? [];
  expect(new Set(functions).size).toBe(8);
  for (const f of functions)
    expect(ddl).toContain(
      "REVOKE ALL ON FUNCTION " + f + " FROM PUBLIC,anon,authenticated,service_role;",
    );
  expect(ddl).not.toMatch(/GRANT EXECUTE/i);
});
it("binds lookup to workspace actor business and reservation", () => {
  expect(ddl).toContain(
    "t.actor=$2 AND t.workspace=$1 AND t.business=$3 AND t.id=$4 AND t.active AND t.admission IS NULL",
  );
});
it("requires enabled service identity and rejects inactive tickets", () => {
  expect(ddl).toContain("enabled boolean not null default false");
  expect(ddl).toContain("WHERE enabled AND technical_user <> $2) THEN RETURN NULL");
  expect(ddl).toContain("IF NOT t.active OR EXISTS");
});
