import { afterAll, beforeAll, expect, it } from "vitest";
import postgres from "postgres";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { disposablePostgresStorageArgs } from "../../../tests/fixtures/disposable-postgres-storage";

// Real PostgreSQL/RLS with production resolvers, isolated from all configured URLs.
// Claims are a SQL fixture, not a GoTrue login; real-JWT acceptance remains separate.
const docker =
  process.platform === "darwin"
    ? "/Applications/Docker.app/Contents/Resources/bin/docker"
    : "docker";
const image = "postgres@sha256:266d3c257594e195b309ae9d1805e54c788f1d7b375f56bf6c367aac6c917e7b";
const container = "techerp-service-execution-ci-" + randomUUID();
const W = "aaaaaaaa-0000-4000-8000-00000000000a",
  B = "aaaaaaaa-0000-4000-8000-00000000000b";
const U = "10000000-0000-4000-8000-000000000002",
  O = "10000000-0000-4000-8000-000000000001";
const R = "30000000-0000-4000-8000-0000000000a8";
const IDs = [
  "50000000-0000-4000-8000-000000000001",
  "50000000-0000-4000-8000-000000000002",
  "50000000-0000-4000-8000-000000000003",
];
const native = process.platform === "darwin" && process.env.TECHERP_NATIVE_PG === "1";
const pgBin = "/Applications/Postgres.app/Contents/Versions/16/bin/";
let nativeStarted = false;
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
  const source = readFileSync(file, "utf8").replaceAll(
      "CREATE FUNCTION ",
      "CREATE OR REPLACE FUNCTION ",
    ),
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
beforeAll(async () => {
  if (native) {
    temporary = mkdtempSync(join(tmpdir(), "techerp-service-execution-pg-"));
    execFileSync(
      pgBin + "initdb",
      [
        "-D",
        join(temporary, "data"),
        "-U",
        "postgres",
        "--auth-local=trust",
        "--auth-host=reject",
        "--no-locale",
        "--encoding=UTF8",
      ],
      { stdio: "pipe", timeout: 30000 },
    );
    execFileSync(
      pgBin + "pg_ctl",
      [
        "-D",
        join(temporary, "data"),
        "-l",
        join(temporary, "postgres.log"),
        "-o",
        "-k " + temporary + " -h '' -F -c jit=off",
        "-w",
        "start",
      ],
      { stdio: "pipe", timeout: 30000 },
    );
    nativeStarted = true;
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
      throw Error("Docker Desktop is required for mandatory SQL permission tests.");
    endpoint = execFileSync(
      docker,
      ["context", "inspect", "--format", "{{.Endpoints.docker.Host}}"],
      { encoding: "utf8", timeout: 10000 },
    ).trim();
    if (!endpoint.startsWith("unix://")) throw Error("Only a local Unix Docker socket is allowed.");
    temporary = mkdtempSync(join(tmpdir(), "techerp-permission-ci-"));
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
      ...disposablePostgresStorageArgs,
      image,
      "-c",
      "fsync=off",
      "-c",
      "jit=off",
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
  await db.unsafe(`
    CREATE ROLE techerp_request_writer NOLOGIN NOBYPASSRLS;
    CREATE SCHEMA extensions;CREATE EXTENSION pgcrypto WITH SCHEMA extensions;
    ALTER TABLE workspaces ADD COLUMN currency text DEFAULT 'BRL';
    ALTER TABLE profiles ADD COLUMN full_name text;
    CREATE TABLE auth.users(id uuid PRIMARY KEY);
    CREATE TYPE contract_role AS ENUM('provider','client');
    CREATE TYPE service_type AS ENUM('one_time','recurring','usage_based','milestone');
    CREATE TYPE service_status AS ENUM('pending','active','paused','cancelled','completed');
    CREATE TYPE service_cadence AS ENUM('monthly','quarterly','yearly','on_delivery');
    CREATE TYPE financial_direction AS ENUM('payable','receivable');
    CREATE TABLE products(id uuid PRIMARY KEY);
    CREATE TABLE contracts(id uuid PRIMARY KEY,workspace_id uuid,owner_id uuid,assigned_to uuid,role contract_role,
      title text,status text,signed_at timestamptz,payment_terms jsonb,total_value numeric,currency text DEFAULT 'BRL',
      contracting_legal_entity_id uuid,legal_entity_id uuid,counterparty_company_id uuid,body_html text,
      metadata jsonb DEFAULT '{}');
    CREATE TABLE legal_entities(id uuid PRIMARY KEY,workspace_id uuid,name text,cnpj text,is_default boolean DEFAULT false,active boolean DEFAULT true);
    CREATE TABLE contract_legacy_discards(contract_id uuid);
    ALTER TABLE companies ADD COLUMN name text,ADD COLUMN cnpj text;
    ALTER TABLE deals ADD COLUMN deleted_at timestamptz,ADD COLUMN legal_entity_id uuid;
    CREATE TABLE work_resource_catalog(resource text PRIMARY KEY,table_name name,responsible_columns text[],parent_column name,parent_resource text,shared boolean);
    INSERT INTO work_resource_catalog VALUES('techservice.services','services',ARRAY['assigned_to','owner_id'],NULL,NULL,false);
    CREATE TABLE projects(id uuid PRIMARY KEY,workspace_id uuid,service_id uuid,name text);
    CREATE TABLE project_billing_configs(id uuid DEFAULT gen_random_uuid(),service_id uuid,status text,valid_from date,valid_to date);
    GRANT SELECT,INSERT,UPDATE ON projects,project_billing_configs TO authenticated;
    CREATE TABLE contract_events(workspace_id uuid,contract_id uuid,actor_id uuid,event_type text,payload jsonb);
    CREATE TABLE financial_entries(id uuid DEFAULT gen_random_uuid(),workspace_id uuid,owner_id uuid,assigned_to uuid,direction financial_direction,
      origin_type text,origin_id uuid,contract_id uuid,service_id uuid,counterparty_company_id uuid,description text,
      amount numeric(14,2),currency text,competence_date date,due_date date,status text,external_ref text,
      installment_number int,installment_total int,notes text,metadata jsonb);
    CREATE UNIQUE INDEX financial_service_once ON financial_entries(service_id,competence_date) WHERE origin_type='service' AND service_id IS NOT NULL;
    CREATE TABLE contract_approvals(contract_id uuid,workspace_id uuid,generation uuid,superseded_at timestamptz,stage text,status text);
    CREATE TABLE contract_commercial_acceptances(id uuid,contract_id uuid,workspace_id uuid,revoked_at timestamptz,content_hash text);
    CREATE TABLE contract_acceptance_billing_releases(id uuid,workspace_id uuid,contract_id uuid,acceptance_id uuid,content_hash text,due_date date);
    CREATE TABLE contract_attachments(id uuid,workspace_id uuid,contract_id uuid,kind text,file_name text,source_id uuid,source_stamp text,created_at timestamptz,ready boolean);
    -- Empty attachments in this bounded suite. The fingerprint itself is canonical.
    CREATE FUNCTION contract_attachment_source_stamp(uuid) RETURNS text LANGUAGE sql AS $$SELECT NULL::text$$;
  `);
  const core = readFileSync(
    "supabase/migrations/20260717211414_32331c68-c891-4539-b3ba-e4275edd87c5.sql",
    "utf8",
  );
  const serviceDdl = core.slice(core.indexOf("CREATE TABLE public.services ("));
  await db.unsafe(serviceDdl.slice(0, serviceDdl.indexOf(";") + 1));
  await db.unsafe(`ALTER TABLE services ADD COLUMN assigned_to uuid,ADD COLUMN unit text,ADD COLUMN billing_model text,
    ADD COLUMN percent numeric,ADD COLUMN percent_base_amount numeric,ADD COLUMN source_deal_line_item_id uuid,
    ADD COLUMN legal_entity_id uuid,ADD COLUMN job_profile_id uuid,ADD COLUMN seniority text,
    ADD COLUMN competencies text[] DEFAULT '{}',ADD COLUMN billing_hold text,ADD COLUMN billing_hold_schedule jsonb;
    CREATE TABLE service_execution_completions(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),workspace_id uuid,service_id uuid UNIQUE REFERENCES services(id),completed_on date,reason text,created_by uuid,created_at timestamptz DEFAULT now());
    ALTER TABLE service_execution_completions ENABLE ROW LEVEL SECURITY;
    REVOKE ALL ON service_execution_completions FROM PUBLIC,anon,authenticated,service_role;
    GRANT SELECT,INSERT,UPDATE,DELETE ON services TO authenticated;
    ALTER TABLE services ENABLE ROW LEVEL SECURITY;ALTER TABLE deals ENABLE ROW LEVEL SECURITY;
    GRANT SELECT ON deals TO authenticated;
  `);
  for (const [file, name] of [
    ["0031_workspace_members_status_inactive.sql", "is_workspace_member"],
    ["0127_rbac_wk_vis_local_per_role.sql", "user_effective_permissions"],
    ["0120_activities_team_scope_active_membership.sql", "my_team_member_pairs"],
    ["0046_view_as_role_only_readonly.sql", "is_read_only_view"],
    ["0216_work_core_prepare.sql", "work_access_context"],
    ["0218_order3_completion_prepare.sql", "work_action_prefix"],
    ["0218_order3_completion_prepare.sql", "work_context_access"],
    ["0218_order3_completion_prepare.sql", "work_record_context_access"],
    ["0218_order3_completion_prepare.sql", "work_record_access"],
    ["0218_order3_completion_prepare.sql", "work_area_authorize"],
    ["0218_order3_completion_prepare.sql", "work_row_access"],
    ["0218_order3_completion_prepare.sql", "work_structure_guard"],
    ["0222_order4_sales_prepare.sql", "sales_context_access"],
    ["0210_finance_core_actions.sql", "finance_access_context"],
    ["0210_finance_core_actions.sql", "finance_context_access"],
    ["0210_finance_core_actions.sql", "finance_scope_access"],
    ["0210_finance_core_actions.sql", "finance_context_entry_access"],
    ["0175_techprojects_cycle4_billing.sql", "project_billing_service_owned"],
    ["0361_service_billing_awaits_signature.sql", "contract_is_signed_for_billing"],
    ["0483_contract_commercial_acceptance.sql", "contract_commercial_internal_approved"],
    ["0483_contract_commercial_acceptance.sql", "contract_commercial_content_hash"],
    ["0483_contract_commercial_acceptance.sql", "contract_service_billing_eligible"],
    ["0483_contract_commercial_acceptance.sql", "service_execution_complete"],
    ["0483_contract_commercial_acceptance.sql", "service_bill_checked"],
    ["0483_contract_commercial_acceptance.sql", "service_activate_with_terms"],
    ["0483_contract_commercial_acceptance.sql", "service_release_signature_billing"],
    ["0483_contract_commercial_acceptance.sql", "work_service_billing_guard"],
    ["0144_crm_reconcile_generated_backfill_guard.sql", "crm_is_derivation_backfill"],
    ["0145_crm_preserve_responsible_during_derivation_backfill.sql", "sync_responsible_columns"],
    ["0316_cnpj_operational_linkage_and_summary.sql", "record_legal_entity_guard"],
    ["0454_contract_legacy_discard_pending.sql", "contract_legacy_discard_link_guard"],
    [
      "0484_service_execution_signature_integrity.sql",
      "contract_service_commercial_signature_hash",
    ],
  ])
    await db.unsafe(sourceFunction("drizzle/migrations/" + file, name));
  await db.unsafe(
    sourceFunction(
      "supabase/migrations/20260702201807_dbc392d9-6c74-4c4e-a34f-e3949206f95f.sql",
      "user_has_permission",
    ),
  );
  await db.unsafe(`
    CREATE POLICY service_view ON services FOR SELECT TO authenticated USING(work_row_access('techservice.services',to_jsonb(services),'view'));
    CREATE POLICY service_create ON services FOR INSERT TO authenticated WITH CHECK(work_row_access('techservice.services',to_jsonb(services),'create'));
    CREATE POLICY service_update ON services FOR UPDATE TO authenticated USING(work_row_access('techservice.services',to_jsonb(services),'update')) WITH CHECK(work_row_access('techservice.services',to_jsonb(services),'update'));
    CREATE POLICY service_delete ON services FOR DELETE TO authenticated USING(work_row_access('techservice.services',to_jsonb(services),'delete'));
    CREATE POLICY deal_view ON deals FOR SELECT TO authenticated USING(sales_context_access((SELECT work_access_context()),workspace_id,'techsales.deals','view',ARRAY[coalesce(assigned_to,owner_id)]));
    CREATE TRIGGER zzzz_work_structure_guard BEFORE INSERT OR UPDATE ON services FOR EACH ROW EXECUTE FUNCTION work_structure_guard('techservice.services');
    CREATE TRIGGER zzzz_work_service_billing_guard BEFORE INSERT OR UPDATE ON services FOR EACH ROW EXECUTE FUNCTION work_service_billing_guard();
    CREATE TRIGGER cnpj_active_legal_entity_id BEFORE INSERT OR UPDATE OF legal_entity_id,workspace_id ON services FOR EACH ROW EXECUTE FUNCTION record_legal_entity_guard('legal_entity_id');
    CREATE TRIGGER trg_sync_responsible BEFORE INSERT OR UPDATE ON services FOR EACH ROW EXECUTE FUNCTION sync_responsible_columns();
    CREATE TRIGGER legacy_discard_link BEFORE INSERT OR UPDATE ON services FOR EACH ROW EXECUTE FUNCTION contract_legacy_discard_link_guard('contract_id');
    REVOKE ALL ON FUNCTION service_bill_checked(uuid,text,date),service_activate_with_terms(uuid,date,jsonb),service_execution_complete(uuid,date,text) FROM PUBLIC,anon;
    GRANT EXECUTE ON FUNCTION service_bill_checked(uuid,text,date),service_activate_with_terms(uuid,date,jsonb),service_execution_complete(uuid,date,text) TO authenticated;
    GRANT EXECUTE ON FUNCTION service_bill_checked(uuid,text,date) TO service_role;
    ALTER TABLE financial_entries ENABLE ROW LEVEL SECURITY;
    GRANT SELECT,INSERT,UPDATE ON financial_entries TO authenticated;
  `);
  const financePolicies = readFileSync(
    "drizzle/migrations/0211_finance_core_activation.sql",
    "utf8",
  );
  for (const prefix of [
    "CREATE POLICY finance_view ON public.financial_entries",
    "CREATE POLICY finance_create ON public.financial_entries",
  ]) {
    const statement = financePolicies.split("\n").find((line) => line.startsWith(prefix));
    if (!statement) throw Error("Missing canonical Finance policy");
    await db.unsafe(statement);
  }
  await db`insert into workspaces(id) values(${W}),(${B})`;
  await db`insert into legal_entities(id,workspace_id,name,cnpj,is_default,active)values('70000000-0000-4000-8000-000000000001',${W},'Synthetic active entity','00000000000000',true,true)`;
  await db`insert into auth.users values(${U}),(${O})`;
  await db`insert into profiles(id,active_workspace_id) values(${U},${W}),(${O},${W})`;
  await db`insert into workspace_members(workspace_id,user_id,status,role) values(${W},${U},'active','member'),(${W},${O},'active','member'),(${B},${U},'active','member')`;
  await db`insert into job_roles(id,workspace_id)values(${R},${W})`;
  await db`insert into user_job_roles(role_id,user_id,workspace_id)values(${R},${U},${W})`;
  await db`insert into deals(id,workspace_id,owner_id)values(${IDs[0]},${W},${U}),(${IDs[1]},${B},${U})`;
  await db`insert into contracts(id,workspace_id,owner_id,role,title,status,signed_at) values(${IDs[2]},${W},${U},'provider','Existing signed contract','active',now())`;
  await db`insert into services(id,workspace_id,owner_id,contract_id,role,name,type,status,quantity,unit_price) values('60000000-0000-4000-8000-000000000001',${W},${U},${IDs[2]},'provider','Existing service','one_time','pending',3,25)`;
  const [before] = await db`select contract_service_commercial_signature_hash(${IDs[2]}) hash`;
  // Supabase's postgres is a non-superuser with BYPASSRLS, and can SET ROLE to
  // the non-bypass writer. A local bootstrap superuser would hide the new
  // function owner's CREATE-schema prerequisite during ALTER FUNCTION OWNER.
  await db.unsafe(`
    CREATE ROLE techerp_fixture_installer NOLOGIN NOSUPERUSER BYPASSRLS INHERIT;
    GRANT postgres,techerp_api_subject TO techerp_fixture_installer;
  `);
  await db.begin(async (tx) => {
    await tx.unsafe("SET LOCAL ROLE techerp_fixture_installer");
    const [installer] =
      await tx`select current_user name,rolsuper,rolbypassrls from pg_roles where rolname=current_user`;
    expect(installer).toMatchObject({
      name: "techerp_fixture_installer",
      rolsuper: false,
      rolbypassrls: true,
    });
    await tx.unsafe(
      readFileSync("drizzle/migrations/0501_standalone_service_execution.sql", "utf8"),
    );
  });
  const [after] = await db`select contract_service_commercial_signature_hash(${IDs[2]}) hash`;
  expect(after.hash).toBe(before.hash);
  for (const key of NORMAL)
    await db`insert into permissions(key,module,resource,action,scope,label_pt,is_system) values(${key},'techservice','services',${key.includes(".create.") ? "create" : key.includes(".update.") ? "update" : key.includes(".delete.") ? "delete" : key.includes(".manage.") ? "manage" : "view"},${key.endsWith(".workspace") ? "workspace" : "own"},${key},true) on conflict do nothing`;
}, 180000);

afterAll(async () => {
  try {
    if (db) await db.end({ timeout: 2 });
  } finally {
    if (nativeStarted)
      execFileSync(pgBin + "pg_ctl", ["-D", join(temporary, "data"), "-m", "fast", "-w", "stop"], {
        stdio: "pipe",
        timeout: 30000,
      });
    if (started) dockerRun("rm", "-f", "-v", container);
    if (temporary) rmSync(temporary, { recursive: true, force: true });
  }
});
const NORMAL = [
  "techservice.services.view.own",
  "techservice.services.create.own",
  "techservice.services.update.own",
  "techservice.services.delete.own",
  "techservice.service_execution.manage.workspace",
  "techsales.deals.view.workspace",
];
const SPECIAL = [
  "techservice.services.create_without_contract.workspace",
  "techservice.services.start_without_contract.workspace",
];
type Tx = postgres.TransactionSql;
async function actor(
  fn: (tx: Tx) => Promise<void>,
  options: {
    missing?: boolean;
    deny?: boolean;
    foreign?: boolean;
    inactive?: boolean;
    readOnly?: boolean;
  } = {},
) {
  const rollback = new Error("fixture rollback");
  try {
    await db.begin(async (tx) => {
      if (options.foreign) await tx`update profiles set active_workspace_id=${B} where id=${U}`;
      if (options.inactive)
        await tx`update workspace_members set status='inactive' where workspace_id=${W} and user_id=${U}`;
      for (const key of [...NORMAL, ...(options.missing ? [] : SPECIAL)])
        await tx`insert into job_role_permission_overrides(workspace_id,role_id,permission_key,effect)values(${W},${R},${key},${options.deny && SPECIAL.includes(key) ? "deny" : "grant"})`;
      const claims: Record<string, unknown> = { sub: U, role: "authenticated" };
      if (options.readOnly) {
        claims.session_id = "90000000-0000-4000-8000-000000000001";
        await tx`insert into view_as_sessions(session_id,mode)values('90000000-0000-4000-8000-000000000001','role')`;
      }
      await tx`select set_config('request.jwt.claims',${JSON.stringify(claims)},true)`;
      await tx.unsafe("SET LOCAL ROLE authenticated");
      await fn(tx);
      throw rollback;
    });
  } catch (error) {
    if (error !== rollback) throw error;
  }
}
const fields = {
  name: "Synthetic operational service",
  role: "provider",
  type: "one_time",
  quantity: 18,
  unit: "horas",
};
const reason = "Execução autorizada com documentação comercial pendente";
async function create(tx: Tx, patch: Record<string, unknown> = {}, request = randomUUID()) {
  return (
    await tx`select service_standalone_create(${request},${tx.json(JSON.parse(JSON.stringify({ ...fields, ...patch })))},${reason}) result`
  )[0].result;
}
async function start(tx: Tx, id: string, date = "2026-01-01", why = reason) {
  return (await tx`select service_execution_start(${id},${date}::date,${why}) result`)[0].result;
}
async function noFinance(tx: Tx) {
  await tx.unsafe("RESET ROLE");
  expect((await tx`select count(*)::int n from financial_entries`)[0].n).toBe(0);
}

it("installs as a non-superuser without retaining private schema CREATE", async () => {
  // Reproduce the actual pre-fix ownership failure, independently of the now
  // installed migration. The entire probe transaction must roll back.
  await expect(
    db.begin(async (tx) => {
      await tx.unsafe("SET LOCAL ROLE techerp_fixture_installer");
      await tx.unsafe(`
        CREATE SCHEMA service_owner_probe;
        GRANT USAGE ON SCHEMA service_owner_probe TO techerp_api_subject;
        CREATE FUNCTION service_owner_probe.visible_service() RETURNS boolean
        LANGUAGE sql AS $$SELECT false$$;
        ALTER FUNCTION service_owner_probe.visible_service() OWNER TO techerp_api_subject;
      `);
    }),
  ).rejects.toMatchObject({ code: "42501" });
  expect((await db`select to_regnamespace('service_owner_probe') is null gone`)[0].gone).toBe(true);
  const [boundary] = await db`select
    (select rolsuper from pg_roles where rolname='techerp_fixture_installer') installer_super,
    (select rolbypassrls from pg_roles where rolname='techerp_api_subject') subject_bypass,
    has_schema_privilege('techerp_api_subject','services_private','USAGE') subject_usage,
    has_schema_privilege('techerp_api_subject','services_private','CREATE') subject_create,
    has_schema_privilege('authenticated','services_private','CREATE') api_create,
    has_table_privilege('techerp_api_subject','services_private.standalone_service_entries','SELECT,INSERT,UPDATE,DELETE') subject_audit_access,
    (select count(*)::int from pg_proc p join pg_namespace n on n.oid=p.pronamespace
      where n.nspname='services_private' and pg_get_userbyid(p.proowner)='techerp_api_subject') writer_owned_functions`;
  expect(boundary).toMatchObject({
    installer_super: false,
    subject_bypass: false,
    subject_usage: true,
    subject_create: false,
    api_create: false,
    subject_audit_access: false,
    writer_owned_functions: 4,
  });
});

it("Standalone service execution allows authorized member", async () =>
  actor(async (tx) => {
    const result = await create(tx);
    expect(result).toMatchObject({
      created: true,
      duplicate: false,
      service: { status: "pending", contract_id: null },
    });
    expect(result.service).not.toHaveProperty("unit_price");
    await noFinance(tx);
  }));
it("Standalone service execution rejects missing permission", async () =>
  actor(
    async (tx) => {
      await expect(create(tx)).rejects.toMatchObject({ code: "42501" });
    },
    { missing: true },
  ));
it("Standalone service execution rejects explicit deny", async () =>
  actor(
    async (tx) => {
      await expect(create(tx)).rejects.toMatchObject({ code: "42501" });
    },
    { deny: true },
  ));
it("Standalone service execution rejects foreign workspace", async () =>
  actor(
    async (tx) => {
      await expect(create(tx, { deal_id: IDs[0] })).rejects.toMatchObject({ code: "42501" });
    },
    { foreign: true },
  ));
it("Standalone service execution rejects inactive member", async () =>
  actor(
    async (tx) => {
      await expect(create(tx)).rejects.toMatchObject({ code: "42501" });
    },
    { inactive: true },
  ));
it("rejects read-only role sessions", async () =>
  actor(
    async (tx) => {
      await expect(create(tx)).rejects.toMatchObject({ code: "42501" });
    },
    { readOnly: true },
  ));
it("creates and completes all four operational types without financial side effects", async () =>
  actor(async (tx) => {
    for (const type of ["one_time", "recurring", "usage_based", "milestone"]) {
      const { service } = await create(tx, { type });
      expect((await start(tx, service.id)).service.status).toBe("active");
      expect((await start(tx, service.id)).duplicate).toBe(true);
      const args = [service.id, "2026-01-02", reason] as const;
      expect(
        (
          await tx`select service_execution_complete(${args[0]},${args[1]}::date,${args[2]}) result`
        )[0].result.duplicate,
      ).toBe(false);
      expect(
        (
          await tx`select service_execution_complete(${args[0]},${args[1]}::date,${args[2]}) result`
        )[0].result.duplicate,
      ).toBe(true);
    }
    await noFinance(tx);
  }));
it("is idempotent per actor workspace request and rejects divergent reuse", async () =>
  actor(async (tx) => {
    const request = randomUUID(),
      a = await create(tx, {}, request),
      b = await create(tx, {}, request);
    expect(b.service.id).toBe(a.service.id);
    expect(b.duplicate).toBe(true);
    await expect(tx.savepoint((sp) => create(sp, { quantity: 19 }, request))).rejects.toMatchObject(
      { code: "23514" },
    );
    await tx.unsafe("RESET ROLE");
    expect(
      (await tx`select count(*)::int n from services_private.standalone_service_entries`)[0].n,
    ).toBe(1);
    expect(
      (await tx`select count(*)::int n from services_private.standalone_service_insert_tickets`)[0]
        .n,
    ).toBe(0);
  }));
it("keeps customer deals out of supplier entries and returns only visible operational sale rows", async () =>
  actor(async (tx) => {
    const sale = await create(tx, { deal_id: IDs[0] });
    await create(tx, { role: "client" });
    await expect(
      tx.savepoint((sp) => create(sp, { role: "client", deal_id: IDs[0] })),
    ).rejects.toMatchObject({ code: "22023" });
    await expect(tx.savepoint((sp) => create(sp, { deal_id: IDs[1] }))).rejects.toMatchObject({
      code: "42501",
    });
    const rows = (await tx`select service_standalone_for_deal(${IDs[0]}) result`)[0].result;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: sale.service.id, role: "provider", contract_id: null });
    expect(rows[0]).not.toHaveProperty("unit_price");
    expect(
      (await tx`select service_execution_context(${sale.service.id}) result`)[0].result,
    ).toMatchObject({
      financialMode: "manual",
      entry: { originDealId: IDs[0], role: "provider" },
      start: null,
    });
  }));
it("rejects raw inserts and immutable economic or origin rewiring", async () =>
  actor(async (tx) => {
    const { service } = await create(tx);
    await expect(
      tx.savepoint(
        (sp) =>
          sp`insert into services(workspace_id,owner_id,contract_id,role,name,type,status)values(${W},${U},NULL,'provider','Forgery','one_time','pending')`,
      ),
    ).rejects.toMatchObject({ code: "42501" });
    for (const patch of [
      { status: "active" },
      { contract_id: IDs[2] },
      { unit_price: 10 },
      { metadata: { manual: true } },
      { next_billing_at: "2026-01-01" },
      { role: "client" },
      { source_deal_line_item_id: IDs[0] },
    ]) {
      const keys = Object.keys(patch),
        params = Object.values(patch).map((x) => (typeof x === "object" ? JSON.stringify(x) : x));
      await expect(
        tx.savepoint((sp) =>
          sp.unsafe(
            "update services set " +
              keys.map((k, i) => '"' + k + '"=$' + (i + 1)).join(",") +
              " where id=$" +
              (keys.length + 1),
            [...params, service.id],
          ),
        ),
      ).rejects.toMatchObject({ code: "42501" });
    }
    await noFinance(tx);
    // Owner seam verifies immutable provenance independently of the older
    // authenticated structure guard's protection against changing an ID.
    await expect(
      tx.savepoint((sp) => sp`update services set id=${randomUUID()} where id=${service.id}`),
    ).rejects.toMatchObject({ code: "42501" });
    await tx`select set_config('request.jwt.claims','{}',true)`;
    await expect(
      tx.savepoint(
        (sp) =>
          sp`insert into services(workspace_id,owner_id,contract_id,role,name,type,status)values(${W},${U},NULL,'provider','Actorless owner bypass','one_time','pending')`,
      ),
    ).rejects.toMatchObject({ code: "42501" });
  }));
it("blocks legacy activation terms and cron generation for standalone rows", async () =>
  actor(async (tx) => {
    const { service } = await create(tx);
    await expect(
      tx.savepoint((sp) => sp`select service_bill_checked(${service.id},'activate',NULL)`),
    ).rejects.toMatchObject({ code: "23514" });
    await expect(
      tx.savepoint(
        (sp) => sp`select service_activate_with_terms(${service.id},NULL,'[{"amount":100}]')`,
      ),
    ).rejects.toMatchObject({ code: "23514" });
    await start(tx, service.id);
    expect(
      (await tx`select service_bill_checked(${service.id},'tick',NULL) result`)[0].result.generated,
    ).toBe(false);
    await tx.unsafe("RESET ROLE");
    await tx`select set_config('request.jwt.claims','{"role":"service_role"}',true)`;
    await tx.unsafe("SET LOCAL ROLE service_role");
    expect(
      (await tx`select service_bill_checked(${service.id},'tick',NULL) result`)[0].result.generated,
    ).toBe(false);
    await noFinance(tx);
  }));
it("protects real start dates and completion from replay or reopening", async () =>
  actor(async (tx) => {
    const { service } = await create(tx);
    await start(tx, service.id);
    await expect(tx.savepoint((sp) => start(sp, service.id, "2026-01-02"))).rejects.toMatchObject({
      code: "23514",
    });
    await expect(
      tx.savepoint((sp) => sp`update services set starts_at='2026-01-02' where id=${service.id}`),
    ).rejects.toMatchObject({ code: "42501" });
    await tx`select service_execution_complete(${service.id},'2026-01-02',${reason})`;
    await expect(
      tx.savepoint((sp) => sp`update services set status='active' where id=${service.id}`),
    ).rejects.toMatchObject({ code: "42501" });
    await noFinance(tx);
  }));
it("requires both start-specific and normal execution permissions", async () =>
  actor(async (tx) => {
    const { service } = await create(tx);
    await tx.unsafe("RESET ROLE");
    await tx`update job_role_permission_overrides set effect='deny' where role_id=${R} and permission_key=${SPECIAL[1]}`;
    await tx.unsafe("SET LOCAL ROLE authenticated");
    await expect(start(tx, service.id)).rejects.toMatchObject({ code: "42501" });
  }));
it("validates only operational fields bounded reasons dates and numeric precision", async () =>
  actor(async (tx) => {
    for (const patch of [
      { unit_price: 100 },
      { currency: "USD" },
      { metadata: {} },
      { owner_id: O },
      { workspace_id: B },
      { quantity: 1.12345 },
      { starts_at: "2026-02-30" },
      { starts_at: "2026-01-02", ends_at: "2026-01-01" },
      { role: "supplier" },
    ])
      await expect(tx.savepoint((sp) => create(sp, patch))).rejects.toMatchObject({
        code: "22023",
      });
    await expect(
      tx.savepoint(
        (sp) => sp`select service_standalone_create(${randomUUID()},${sp.json(fields)},'short')`,
      ),
    ).rejects.toMatchObject({ code: "22023" });
    const { service } = await create(tx);
    await expect(tx.savepoint((sp) => start(sp, service.id, "2099-01-01"))).rejects.toMatchObject({
      code: "22023",
    });
  }));
it("keeps provenance private immutable and UUID tickets single-use", async () =>
  actor(async (tx) => {
    const { service } = await create(tx);
    for (const table of [
      "standalone_service_entries",
      "execution_starts",
      "standalone_service_insert_tickets",
    ])
      await expect(
        tx.savepoint((sp) => sp.unsafe("select * from services_private." + table)),
      ).rejects.toMatchObject({ code: "42501" });
    await tx`delete from services where id=${service.id}`;
    await expect(
      tx.savepoint(
        (sp) =>
          sp`insert into services(id,workspace_id,owner_id,role,name,type,status)values(${service.id},${W},${U},'provider','Reuse','one_time','pending')`,
      ),
    ).rejects.toMatchObject({ code: "42501" });
    await tx.unsafe("RESET ROLE");
    await expect(
      tx.savepoint(
        (sp) =>
          sp`update services_private.standalone_service_entries set reason='Replace immutable history' where service_id=${service.id}`,
      ),
    ).rejects.toMatchObject({ code: "42501" });
  }));
it("preserves additional restrictive RLS and atomically rolls back failed creation", async () =>
  actor(async (tx) => {
    await tx.unsafe("RESET ROLE");
    await tx.unsafe(
      "CREATE POLICY fixture_service_hide ON services AS RESTRICTIVE FOR SELECT TO authenticated USING(false)",
    );
    await tx.unsafe("SET LOCAL ROLE authenticated");
    await expect(tx.savepoint((sp) => create(sp))).rejects.toMatchObject({ code: "42501" });
    await tx.unsafe("RESET ROLE");
    expect(
      (await tx`select count(*)::int n from services_private.standalone_service_entries`)[0].n,
    ).toBe(0);
    expect(
      (await tx`select count(*)::int n from services_private.standalone_service_insert_tickets`)[0]
        .n,
    ).toBe(0);
  }));
it("keeps all legacy contract service hashes and activation financial behavior", async () =>
  actor(async (tx) => {
    await tx.unsafe("RESET ROLE");
    const before = (await tx`select contract_service_commercial_signature_hash(${IDs[2]}) h`)[0].h;
    for (const key of [
      "techservice.billing.manage.workspace",
      "techfinance.entries.view.workspace",
      "techfinance.entries.create.own",
    ])
      await tx`insert into job_role_permission_overrides(workspace_id,role_id,permission_key,effect) values(${W},${R},${key},'grant')`;
    await tx.unsafe("SET LOCAL ROLE authenticated");
    const { service } = await create(tx);
    await start(tx, service.id);
    await tx`select service_execution_complete(${service.id},'2026-01-02',${reason})`;
    await tx.unsafe("RESET ROLE");
    expect((await tx`select contract_service_commercial_signature_hash(${IDs[2]}) h`)[0].h).toBe(
      before,
    );
    await tx.unsafe("SET LOCAL ROLE authenticated");
    const legacy = (
      await tx`select service_bill_checked('60000000-0000-4000-8000-000000000001','activate','2026-01-01') result`
    )[0].result;
    expect(legacy.generated).toBe(true);
    expect(legacy.service.contract_id).toBe(IDs[2]);
    await tx.unsafe("RESET ROLE");
    expect((await tx`select amount,direction from financial_entries`)[0]).toMatchObject({
      amount: "75.00",
      direction: "receivable",
    });
    // Legacy activation changes operational fields, so compare the frozen old
    // contract before/after creating the unrelated standalone rows only via JSON.
    expect(typeof before).toBe("string");
    expect(
      (await tx`select count(*)::int n from services_private.standalone_service_entries`)[0].n,
    ).toBe(1);
  }));
it("allows operational quantity and description edits after starting without financial permissions", async () =>
  actor(async (tx) => {
    const { service } = await create(tx);
    await start(tx, service.id);
    await tx`update services set quantity=20,description='Operational progress only' where id=${service.id}`;
    expect(
      (await tx`select quantity,description from services where id=${service.id}`)[0],
    ).toMatchObject({ quantity: "20.0000", description: "Operational progress only" });
    expect(
      (await tx`select services_private.operational_service_authorized(${service.id},${W}) ok`)[0]
        .ok,
    ).toBe(true);
    expect(
      (await tx`select services_private.operational_service_authorized(${service.id},${B}) ok`)[0]
        .ok,
    ).toBe(false);
    await noFinance(tx);
  }));
it("keeps private helper boolean checks and table ACLs closed for unauthorized contexts", async () =>
  actor(async (tx) => {
    const { service } = await create(tx);
    await tx.unsafe("RESET ROLE");
    await tx`update job_role_permission_overrides set effect='deny' where role_id=${R} and permission_key='techservice.services.update.own'`;
    await tx.unsafe("SET LOCAL ROLE authenticated");
    expect(
      (await tx`select services_private.operational_service_authorized(${service.id},${W}) ok`)[0]
        .ok,
    ).toBe(false);
    await tx`select set_config('request.jwt.claims','{"role":"authenticated"}',true)`;
    expect(
      (await tx`select services_private.operational_service_authorized(${service.id},${W}) ok`)[0]
        .ok,
    ).toBe(false);
  }));
it("redacts inaccessible deal links and uses only same-workspace historical actor names", async () =>
  actor(async (tx) => {
    const { service } = await create(tx, { deal_id: IDs[0] });
    await start(tx, service.id);
    await tx.unsafe("RESET ROLE");
    await tx`update profiles set full_name='Synthetic operator' where id=${U}`;
    await tx`update job_role_permission_overrides set effect='deny' where role_id=${R} and permission_key='techsales.deals.view.workspace'`;
    await tx.unsafe("SET LOCAL ROLE authenticated");
    const context = (await tx`select service_execution_context(${service.id}) result`)[0].result;
    expect(context).toMatchObject({
      entry: { originDealId: null, actorName: "Synthetic operator" },
      start: { actorName: "Synthetic operator" },
    });
    expect(JSON.stringify(context)).not.toContain("email");
    await tx.unsafe("RESET ROLE");
    await tx`update services set assigned_to=${O} where id=${service.id}`;
    await tx`insert into user_job_roles(role_id,user_id,workspace_id) values(${R},${O},${W})`;
    await tx`update workspace_members set status='inactive' where workspace_id=${W} and user_id=${U}`;
    await tx`select set_config('request.jwt.claims',${JSON.stringify({ role: "authenticated", sub: O })},true)`;
    await tx.unsafe("SET LOCAL ROLE authenticated");
    expect(
      (await tx`select service_execution_context(${service.id}) result`)[0].result.entry.actorName,
    ).toBe("Synthetic operator");
    await tx.unsafe("RESET ROLE");
    await tx`delete from workspace_members where workspace_id=${W} and user_id=${U}`;
    await tx.unsafe("SET LOCAL ROLE authenticated");
    expect(
      (await tx`select service_execution_context(${service.id}) result`)[0].result.entry.actorName,
    ).toBeNull();
  }));
it("blocks project and billing-config association without mutating existing project data", async () =>
  actor(async (tx) => {
    const { service } = await create(tx);
    await tx.unsafe("RESET ROLE");
    const id = randomUUID();
    await tx`insert into projects(id,workspace_id,service_id,name)values(${id},${W},'60000000-0000-4000-8000-000000000001','Existing project')`;
    const before = await tx`select * from projects order by id`;
    await tx.unsafe("SET LOCAL ROLE authenticated");
    await expect(
      tx.savepoint((sp) => sp`update projects set service_id=${service.id} where id=${id}`),
    ).rejects.toMatchObject({ code: "23514" });
    await expect(
      tx.savepoint(
        (sp) =>
          sp`insert into projects(id,workspace_id,service_id,name)values(${randomUUID()},${W},${service.id},'Forbidden association')`,
      ),
    ).rejects.toMatchObject({ code: "23514" });
    await expect(
      tx.savepoint(
        (sp) =>
          sp`insert into project_billing_configs(service_id,status,valid_from)values(${service.id},'active','2026-01-01')`,
      ),
    ).rejects.toMatchObject({ code: "23514" });
    await tx.unsafe("RESET ROLE");
    expect(await tx`select * from projects order by id`).toEqual(before);
    expect((await tx`select count(*)::int n from project_billing_configs`)[0].n).toBe(0);
  }));
it("blocks all automatic finance origins while preserving separately authorized manual Finance", async () =>
  actor(async (tx) => {
    const { service } = await create(tx);
    await start(tx, service.id);
    await tx.unsafe("RESET ROLE");
    for (const key of ["techfinance.entries.view.workspace", "techfinance.entries.create.own"])
      await tx`insert into job_role_permission_overrides(workspace_id,role_id,permission_key,effect) values(${W},${R},${key},'grant')`;
    await tx.unsafe("SET LOCAL ROLE authenticated");
    for (const origin of ["service", "contract", "project_milestone", "project_measurement"])
      await expect(
        tx.savepoint(
          (sp) =>
            sp`insert into financial_entries(workspace_id,owner_id,service_id,origin_type,direction,amount,currency,status)values(${W},${U},${service.id},${origin},'receivable',33,'BRL','open')`,
        ),
      ).rejects.toMatchObject({ code: "23514" });
    await tx`insert into financial_entries(workspace_id,owner_id,service_id,origin_type,direction,amount,currency,status)values(${W},${U},${service.id},'manual','receivable',33,'BRL','open')`;
    await tx.unsafe("RESET ROLE");
    expect(await tx`select amount,origin_type from financial_entries`).toEqual([
      { amount: "33.00", origin_type: "manual" },
    ]);
  }));
it("bounds the deal projection and refuses to silently omit services beyond500", async () =>
  actor(async (tx) => {
    const { service } = await create(tx, { deal_id: IDs[0] });
    await tx.unsafe("RESET ROLE");
    // Bulk physical fixture copied from one genuine authorized entry. This case
    // tests the read boundary, not500repetitions of creation (covered separately).
    await tx`insert into services_private.standalone_service_entries
    select (jsonb_populate_record(null::services_private.standalone_service_entries,to_jsonb(e)||jsonb_build_object(
      'service_id',md5('bounded-service-'||g)::uuid,'request_id',md5('bounded-request-'||g)::uuid))).*
    from services_private.standalone_service_entries e cross join generate_series(1,500) g where e.service_id=${service.id}`;
    await tx`insert into services_private.standalone_service_insert_tickets
    select e.service_id,e.workspace_id,e.actor_id,'create' from services_private.standalone_service_entries e where e.service_id<>${service.id}`;
    await tx`insert into services
    select (jsonb_populate_record(null::services,to_jsonb(s)||jsonb_build_object('id',e.service_id))).*
    from services s cross join services_private.standalone_service_entries e where s.id=${service.id} and e.service_id<>s.id`;
    await tx.unsafe("SET LOCAL ROLE authenticated");
    await expect(tx`select service_standalone_for_deal(${IDs[0]})`).rejects.toMatchObject({
      code: "22023",
    });
  }));
it("preserves canonical active legal-entity and responsible-person triggers atomically", async () =>
  actor(async (tx) => {
    const { service } = await create(tx);
    const [row] = await tx`select legal_entity_id,assigned_to from services where id=${service.id}`;
    expect(row).toMatchObject({
      legal_entity_id: "70000000-0000-4000-8000-000000000001",
      assigned_to: U,
    });
    await tx.unsafe("RESET ROLE");
    await tx`update legal_entities set active=false where workspace_id=${W}`;
    await tx.unsafe("SET LOCAL ROLE authenticated");
    await expect(tx.savepoint((sp) => create(sp))).rejects.toMatchObject({ code: "23514" });
    await tx.unsafe("RESET ROLE");
    expect(
      (await tx`select count(*)::int n from services_private.standalone_service_entries`)[0].n,
    ).toBe(1);
    expect(
      (await tx`select count(*)::int n from services_private.standalone_service_insert_tickets`)[0]
        .n,
    ).toBe(0);
  }));
it("inherits the selected own legal entity from the sale without repricing and rejects invalid entities atomically", async () =>
  actor(async (tx) => {
    await tx.unsafe("RESET ROLE");
    await tx`insert into legal_entities(id,workspace_id,name,cnpj,is_default,active)values('70000000-0000-4000-8000-000000000002',${W},'Second own entity','00000000000001',false,true),('70000000-0000-4000-8000-000000000003',${B},'Foreign entity','00000000000002',true,true)`;
    await tx`update deals set legal_entity_id='70000000-0000-4000-8000-000000000002' where id=${IDs[0]}`;
    await tx.unsafe("SET LOCAL ROLE authenticated");
    const { service } = await create(tx, { deal_id: IDs[0] });
    expect(
      (await tx`select legal_entity_id,unit_price from services where id=${service.id}`)[0],
    ).toMatchObject({
      legal_entity_id: "70000000-0000-4000-8000-000000000002",
      unit_price: "0.00",
    });
    await tx.unsafe("RESET ROLE");
    await tx`update legal_entities set active=false where id='70000000-0000-4000-8000-000000000002'`;
    await tx.unsafe("SET LOCAL ROLE authenticated");
    await expect(tx.savepoint((sp) => create(sp, { deal_id: IDs[0] }))).rejects.toMatchObject({
      code: "23514",
    });
    await tx.unsafe("RESET ROLE");
    await tx`update deals set legal_entity_id='70000000-0000-4000-8000-000000000003' where id=${IDs[0]}`;
    await tx.unsafe("SET LOCAL ROLE authenticated");
    await expect(tx.savepoint((sp) => create(sp, { deal_id: IDs[0] }))).rejects.toMatchObject({
      code: "23514",
    });
    await tx.unsafe("RESET ROLE");
    expect(
      (await tx`select count(*)::int n from services_private.standalone_service_entries`)[0].n,
    ).toBe(1);
    expect(
      (await tx`select count(*)::int n from services_private.standalone_service_insert_tickets`)[0]
        .n,
    ).toBe(0);
  }));
