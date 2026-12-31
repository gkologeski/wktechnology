import { afterAll, beforeAll, expect, it } from "vitest";
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { randomUUID, createHash } from "node:crypto";

// Execute only in this disposable, network-none PostgreSQL. No configured DB URL.
const docker =
  process.platform === "darwin"
    ? "/Applications/Docker.app/Contents/Resources/bin/docker"
    : "docker";
const image = "postgres@sha256:266d3c257594e195b309ae9d1805e54c788f1d7b375f56bf6c367aac6c917e7b";
const name = "techerp-legacy-installers-" + randomUUID();
const files = ["0583_conditional_schedule_recovery.sql", "0585_auth_storage_window.sql"];
const sql = files.map((file) => readFileSync("drizzle/migrations/" + file, "utf8"));
const expectedHashes = [
  "8a29198aa03a29c1dfe15763ede132098e5b07ba2255a6ef9408f226ca16f7ce",
  "84adb07858204120448d9d692217312b0be7a81e0feb25d528c7f227b7f27fa6",
];
let started = false;
function cli(args: string[]) {
  return execFileSync(docker, args, {
    encoding: "utf8",
    timeout: 15000,
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}
function query(statement: string, success = true) {
  const r = spawnSync(
    docker,
    [
      "exec",
      "-i",
      name,
      "psql",
      "-XqAt",
      "-h",
      "/tmp",
      "-U",
      "postgres",
      "-v",
      "ON_ERROR_STOP=1",
      "-v",
      "VERBOSITY=sqlstate",
    ],
    { input: statement, encoding: "utf8", timeout: 15000 },
  );
  if (success) expect(r.status, r.stderr).toBe(0);
  else expect(r.status).not.toBe(0);
  return { text: r.stdout.trim(), error: r.stderr };
}
const pair = "76b03ef1-b805-435b-bf69-ee05606e8089";
const state = (site: string, phase: string, run = pair) =>
  query(`UPDATE techerp_handoff26.state SET site='${site}',phase='${phase}',pair='${run}';`);
const metadata = () =>
  query(
    "SELECT md5(string_agg(pg_get_functiondef(oid)||coalesce(proacl::text,''),'|' ORDER BY proname)) FROM pg_proc WHERE pronamespace='migration_private'::regnamespace;",
  ).text;
beforeAll(async () => {
  cli([
    "run",
    "-d",
    "--rm",
    "--pull",
    "never",
    "--name",
    name,
    "--network",
    "none",
    "--read-only",
    "--user",
    "70:70",
    "--cap-drop",
    "ALL",
    "--security-opt",
    "no-new-privileges",
    "--memory",
    "512m",
    "--pids-limit",
    "100",
    "--tmpfs",
    "/var/lib/postgresql/data:rw,nosuid,nodev,noexec,size=16m,uid=70,gid=70,mode=0700",
    "--tmpfs",
    "/tmp:rw,nosuid,nodev,noexec,size=256m,mode=1777",
    "--entrypoint",
    "sh",
    image,
    "-ec",
    "initdb -D /tmp/pg -U postgres --auth-host=reject --auth-local=trust --no-locale -E UTF8 >/dev/null; exec postgres -D /tmp/pg -k /tmp -c listen_addresses= -c max_connections=12",
  ]);
  started = true;
  let ready = false;
  for (let i = 0; i < 80; i++) {
    const r = spawnSync(docker, ["exec", name, "pg_isready", "-h", "/tmp", "-U", "postgres"], {
      stdio: "ignore",
      timeout: 2000,
    });
    if (r.status === 0) {
      ready = true;
      break;
    }
    await new Promise((r) => setTimeout(r, 50));
  }
  expect(ready).toBe(true);
  query(`CREATE ROLE anon;CREATE ROLE authenticated;CREATE ROLE service_role;
    CREATE SCHEMA migration_private;REVOKE ALL ON SCHEMA migration_private FROM PUBLIC,anon,authenticated,service_role;
    CREATE SCHEMA techerp_handoff26;CREATE TABLE techerp_handoff26.state(singleton boolean,site text,phase text,seq int,turn int,pair uuid);
    INSERT INTO techerp_handoff26.state VALUES(true,'target','primary',1,1,'${pair}');
    CREATE SCHEMA cron;CREATE TABLE cron.job(jobname text);
    CREATE FUNCTION migration_private.recover36_v63(bigint,bigint) RETURNS text LANGUAGE sql AS $$SELECT 'synthetic old version'::text$$;
    REVOKE ALL ON FUNCTION migration_private.recover36_v63(bigint,bigint) FROM PUBLIC,anon,authenticated,service_role;`);
  // Only install the immutable literal definitions in the fixture, never call
  // agenda activation/recovery. Production installers themselves remain unchanged.
  for (const [i, source] of sql.entries()) {
    expect(createHash("sha256").update(source).digest("hex")).toBe(expectedHashes[i]);
    const payload = /EXECUTE\s+\$ddl\$([\s\S]*?)\$ddl\$;/i.exec(source)?.[1];
    expect(payload).toBeTruthy();
    const revoke = /REVOKE ALL ON FUNCTION[^;]+;/i.exec(source)?.[0];
    expect(revoke).toBeTruthy();
    query(payload! + "\n;\n" + revoke!);
  }
}, 30000);
afterAll(() => {
  if (started) cli(["rm", "-f", "-v", name]);
});
it("immutable legacy installers do not change a destination database", () => {
  state("target", "primary");
  const before = metadata();
  for (const source of sql) query(source);
  expect(metadata()).toBe(before);
});
it("immutable legacy installers do not change another source pair", () => {
  state("source", "primary", "00000000-0000-4000-8000-000000000001");
  const before = metadata();
  for (const source of sql) query(source);
  expect(metadata()).toBe(before);
});
it("source recovery installer refuses secondary authority before installation", () => {
  state("source", "secondary");
  const before = metadata();
  expect(query(sql[0], false).error).toContain("P0001");
  expect(metadata()).toBe(before);
});
it("metadata window refuses secondary authority with a bounded operator transaction", () => {
  state("source", "secondary");
  expect(
    query(
      "BEGIN;SET LOCAL transaction_timeout='5s';SELECT migration_private.lock_metadata_0585();COMMIT;",
      false,
    ).error,
  ).toContain("P0001");
});
it("legacy private operators grant no execution or schema access to application roles", () => {
  expect(
    query(
      "SELECT count(*)=3 AND bool_and(proowner='postgres'::regrole AND NOT prosecdef AND EXISTS(SELECT FROM unnest(proconfig) v WHERE replace(v,' ','')='search_path=pg_catalog,pg_temp')) FROM pg_proc WHERE pronamespace='migration_private'::regnamespace AND proname IN ('arm36_v82','recover36_v82','lock_metadata_0585');",
    ).text,
  ).toBe("t");
  for (const role of ["anon", "authenticated", "service_role"]) {
    expect(query(`SELECT has_schema_privilege('${role}','migration_private','USAGE');`).text).toBe(
      "f",
    );
    expect(
      query(
        `SELECT bool_and(NOT has_function_privilege('${role}',oid,'EXECUTE')) FROM pg_proc WHERE pronamespace='migration_private'::regnamespace;`,
      ).text,
    ).toBe("t");
    expect(
      query(`SET ROLE ${role};SELECT migration_private.arm36_v82(60);`, false).error,
    ).toContain("42501");
  }
});
it("legacy tests never activate or create an agenda", () => {
  expect(query("SELECT count(*) FROM cron.job;").text).toBe("0");
});
