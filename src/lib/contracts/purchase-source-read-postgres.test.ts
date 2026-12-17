import { afterAll, beforeAll, expect, it } from "vitest";
import postgres from "postgres";
import { execFileSync } from "node:child_process";
import { chownSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";

// Real PostgreSQL/RLS with production resolvers, isolated from all configured URLs.
// Claims are a SQL fixture, not a GoTrue login; real-JWT acceptance remains separate.
const docker =
  process.platform === "darwin"
    ? "/Applications/Docker.app/Contents/Resources/bin/docker"
    : "docker";
const image = "postgres@sha256:266d3c257594e195b309ae9d1805e54c788f1d7b375f56bf6c367aac6c917e7b";
const container = "techerp-contract-create-ci-" + randomUUID();
const W = "aaaaaaaa-0000-4000-8000-00000000000a",
  B = "aaaaaaaa-0000-4000-8000-00000000000b";
const U = "10000000-0000-4000-8000-000000000002";
const R = "30000000-0000-4000-8000-0000000000a8";
const S = "60000000-0000-4000-8000-000000000002";
const E = "60000000-0000-4000-8000-000000000003";
let endpoint = "",
  temporary = "",
  started = false;
let db: ReturnType<typeof postgres>;
const dockerRun = (...args: string[]) =>
  execFileSync(docker, ["--host", endpoint, ...args], {
    encoding: "utf8",
    timeout: 90000,
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
function sourceFunction(file: string, name: string) {
  const source = readFileSync(file, "utf8"),
    start = source.indexOf(
      "CREATE OR REPLACE FUNCTION " + (name.includes(".") ? name : "public." + name) + "(",
    );
  if (start < 0) throw Error("Missing production function: " + name);
  const tail = source.slice(start),
    opening = /\bAS\s+(\$[a-z_]*\$)/i.exec(tail);
  if (!opening) throw Error("Missing SQL function body: " + name);
  const end = tail.indexOf(opening[1], opening.index + opening[0].length);
  if (end < 0) throw Error("Incomplete SQL function: " + name);
  return tail.slice(0, end + opening[1].length) + ";";
}
const native = process.env.TECHERP_NATIVE_PG === "1";
const pgBin = process.env.TECHERP_PG_BIN ?? "/usr/bin/";
const root = process.platform === "linux" && process.getuid?.() === 0;
function pg(command: string, args: string[]) {
  return root
    ? execFileSync("runuser", ["-u", "nobody", "--", pgBin + command, ...args], {
        stdio: "pipe",
        timeout: 30000,
      })
    : execFileSync(pgBin + command, args, { stdio: "pipe", timeout: 30000 });
}
beforeAll(async () => {
  temporary = mkdtempSync(join(tmpdir(), "techerp-contract-create-"));
  if (native) {
    if (root) chownSync(temporary, 65534, 65534);
    pg("initdb", [
      "-D",
      join(temporary, "data"),
      "-U",
      "postgres",
      "--auth-local=trust",
      "--auth-host=reject",
      "--no-locale",
      "--encoding=UTF8",
    ]);
    pg("pg_ctl", [
      "-D",
      join(temporary, "data"),
      "-l",
      join(temporary, "postgres.log"),
      "-o",
      "-k " + temporary + " -h '' -F -p 5432",
      "-w",
      "start",
    ]);
    started = true;
    db = postgres({
      host: temporary,
      port: 5432,
      database: "postgres",
      username: "postgres",
      max: 1,
      connect_timeout: 1,
      onnotice: () => {},
    });
  } else {
    if (process.platform === "darwin" && !existsSync(docker))
      throw Error("Docker Desktop is required.");
    endpoint = execFileSync(
      docker,
      ["context", "inspect", "--format", "{{.Endpoints.docker.Host}}"],
      { encoding: "utf8", timeout: 10000 },
    ).trim();
    if (!endpoint.startsWith("unix://")) throw Error("Only local Docker is allowed.");
    const password = randomUUID() + randomUUID(),
      envFile = join(temporary, "postgres.env");
    writeFileSync(
      envFile,
      "POSTGRES_DB=techerp_permission_ci\nPOSTGRES_PASSWORD=" + password + "\n",
      { mode: 0o600 },
    );
    dockerRun(
      "run",
      "-d",
      "--rm",
      "--name",
      container,
      "--env-file",
      envFile,
      "-p",
      "127.0.0.1::5432",
      image,
      "-c",
      "fsync=off",
    );
    started = true;
    const mapped = dockerRun("port", container, "5432/tcp");
    if (!/^127\.0\.0\.1:\d+$/.test(mapped)) throw Error("Unexpected disposable DB binding");
    db = postgres({
      host: "127.0.0.1",
      port: Number(mapped.split(":")[1]),
      database: "techerp_permission_ci",
      username: "postgres",
      password,
      max: 1,
      connect_timeout: 1,
      onnotice: () => {},
    });
  }
  let ready = false;
  for (let attempt = 0; attempt < 100; attempt++) {
    try {
      await db`select 1`;
      ready = true;
      break;
    } catch {
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  if (!ready) throw Error("Disposable PostgreSQL did not become ready");
  await db.unsafe(readFileSync("tests/fixtures/permission-postgres-ci.sql", "utf8"));
  for (const [file, name] of [
    ["drizzle/migrations/0031_workspace_members_status_inactive.sql", "is_workspace_member"],
    ["drizzle/migrations/0127_rbac_wk_vis_local_per_role.sql", "user_effective_permissions"],
    ["drizzle/migrations/0120_activities_team_scope_active_membership.sql", "my_team_member_pairs"],
    ["drizzle/migrations/0046_view_as_role_only_readonly.sql", "is_read_only_view"],
    ["drizzle/migrations/0216_work_core_prepare.sql", "work_access_context"],
    ["drizzle/migrations/0218_order3_completion_prepare.sql", "work_action_prefix"],
    ["drizzle/migrations/0218_order3_completion_prepare.sql", "work_context_access"],
    ["drizzle/migrations/0218_order3_completion_prepare.sql", "work_area_authorize"],
    ["drizzle/migrations/0210_finance_core_actions.sql", "finance_access_context"],
    ["drizzle/migrations/0222_order4_sales_prepare.sql", "sales_access_context"],
    ["drizzle/migrations/0222_order4_sales_prepare.sql", "sales_context_access"],
  ])
    await db.unsafe(sourceFunction(file, name));
  await db.unsafe(readFileSync("tests/fixtures/contract-proposal.sql", "utf8"));
  await db.unsafe(`ALTER TABLE contracts ADD COLUMN contracting_legal_entity_id uuid,ADD COLUMN legal_entity_id uuid;
    REVOKE SELECT ON contracts FROM authenticated;
    GRANT SELECT(id,workspace_id,owner_id,assigned_to,contracting_legal_entity_id) ON contracts TO authenticated;
    CREATE TABLE services(id uuid PRIMARY KEY,workspace_id uuid,owner_id uuid);
    CREATE FUNCTION contract_create_batch(jsonb,jsonb,boolean) RETURNS jsonb LANGUAGE sql AS $$ SELECT '{}'::jsonb $$;
    `);
  // Apply the recorded forward and reversal migrations to prove the temporary
  // experiment leaves no role/function or changed grants in the final state.
  await db.unsafe(
    readFileSync("drizzle/migrations/0570_contract_create_authenticated_writer.sql", "utf8"),
  );
  await db.unsafe(
    readFileSync("drizzle/migrations/0571_retire_unused_contract_writer.sql", "utf8"),
  );
  await db`insert into workspaces(id) values(${W}),(${B})`;
  await db`insert into profiles(id,active_workspace_id) values(${U},${W})`;
  await db`insert into workspace_members(workspace_id,user_id) values(${W},${U})`;
  await db`insert into job_roles(id,workspace_id) values(${R},${W})`;
  await db`insert into user_job_roles(role_id,user_id,workspace_id,owner_id) values(${R},${U},${W},${U})`;
  await db`insert into contracts(id,workspace_id,owner_id,contracting_legal_entity_id,legal_entity_id) values(${S},${W},${U},${E},${E})`;
}, 120000);
afterAll(async () => {
  if (db) await db.end();
  if (started) {
    if (native) pg("pg_ctl", ["-D", join(temporary, "data"), "-m", "immediate", "-w", "stop"]);
    else dockerRun("rm", "-f", "-v", container);
  }
  if (temporary) rmSync(temporary, { recursive: true, force: true });
}, 30000);

async function subject(
  fn: (tx: postgres.TransactionSql) => Promise<void>,
  options: { keys?: boolean; deny?: boolean; inactive?: boolean; workspace?: string } = {},
) {
  const rollback = new Error("rollback");
  try {
    await db.begin(async (tx) => {
      await tx`update profiles set active_workspace_id=${options.workspace ?? W} where id=${U}`;
      if (options.inactive)
        await tx`update workspace_members set status='inactive' where user_id=${U}`;
      for (const key of ["techcontracts.contracts.view.workspace"]) {
        if (options.keys !== false)
          await tx`insert into job_role_permission_overrides(workspace_id,role_id,permission_key,effect) values(${W},${R},${key},${options.deny ? "deny" : "grant"})`;
      }
      await tx`select set_config('request.jwt.claims',${JSON.stringify({ sub: U, role: "authenticated" })},true)`;
      await tx.unsafe("SET LOCAL ROLE authenticated");
      await fn(tx);
      throw rollback;
    });
  } catch (error) {
    if (error !== rollback) throw error;
  }
}
async function readSource(tx: postgres.TransactionSql) {
  return tx`select id,contracting_legal_entity_id from contracts where id=${S}`;
}
it("purchase source SQL reproduces the forbidden internal column", async () => {
  await expect(
    subject(async (tx) => {
      await tx`select id,legal_entity_id from contracts where id=${S}`;
    }),
  ).rejects.toThrow(/permission denied for table contracts/);
});
it("purchase source SQL allows an authorized active member", async () => {
  await subject(async (tx) => {
    expect(await readSource(tx)).toMatchObject([{ id: S, contracting_legal_entity_id: E }]);
  });
});
it("purchase source SQL rejects missing permission", async () => {
  await subject(
    async (tx) => {
      expect(await readSource(tx)).toHaveLength(0);
    },
    { keys: false },
  );
});
it("purchase source SQL respects explicit deny", async () => {
  await subject(
    async (tx) => {
      expect(await readSource(tx)).toHaveLength(0);
    },
    { deny: true },
  );
});
it("purchase source SQL isolates foreign workspace", async () => {
  await subject(
    async (tx) => {
      expect(await readSource(tx)).toHaveLength(0);
    },
    { workspace: B },
  );
});
it("purchase source SQL rejects inactive membership", async () => {
  await subject(
    async (tx) => {
      expect(await readSource(tx)).toHaveLength(0);
    },
    { inactive: true },
  );
});
it("purchase source SQL leaves the internal field private and retires the unused writer", async () => {
  const [result] =
    await db`select has_column_privilege('authenticated','contracts','legal_entity_id','SELECT') as internal,
    to_regprocedure('public.contract_create_authenticated(jsonb,jsonb,boolean)') is null as retired,
    exists(select 1 from pg_roles where rolname='techerp_contract_writer') as writer`;
  expect(result).toEqual({ internal: false, retired: true, writer: false });
});
