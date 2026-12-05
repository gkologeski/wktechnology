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
const ASSOCIATION_KEY = "techservice.services.associate_contract.workspace";
const CONTRACT_VIEW = "techcontracts.contracts.view.workspace";
const COMPANY_VIEW = "techsales.companies.view.workspace";
const ASSOCIATION_DEAL = "51000000-0000-4000-8000-000000000001";
const COMPANY_A = "71000000-0000-4000-8000-000000000001";
const COMPANY_B = "71000000-0000-4000-8000-000000000002";
const ASSOCIATION_CONTRACT = "81000000-0000-4000-8000-000000000001";
const PURCHASE_CONTRACT = "81000000-0000-4000-8000-000000000002";
const OTHER_COMPANY_CONTRACT = "81000000-0000-4000-8000-000000000003";
const native = process.platform === "darwin" && process.env.TECHERP_NATIVE_PG === "1";
const pgBin = "/Applications/Postgres.app/Contents/Versions/16/bin/";
let nativeStarted = false;
let endpoint = "",
  temporary = "",
  started = false;
let db: ReturnType<typeof postgres>;
let newDisposableClient: () => ReturnType<typeof postgres>;
let lastFixtureQuery = "";
const dockerRun = (...args: string[]) =>
  execFileSync(docker, ["--host", endpoint, ...args], {
    encoding: "utf8",
    timeout: 90000,
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
function sourceFunction(file: string, name: string, last = false) {
  const source = readFileSync(file, "utf8").replaceAll(
      "CREATE FUNCTION ",
      "CREATE OR REPLACE FUNCTION ",
    ),
    marker = "CREATE OR REPLACE FUNCTION " + (name.includes(".") ? name : "public." + name) + "(",
    start = last ? source.lastIndexOf(marker) : source.indexOf(marker);
  if (start < 0) throw Error("Missing production function: " + name);
  const tail = source.slice(start),
    opening = /\bAS\s+(\$[a-z_]*\$)/i.exec(tail);
  if (!opening) throw Error("Missing SQL function body: " + name);
  const end = tail.indexOf(opening[1], opening.index + opening[0].length);
  if (end < 0) throw Error("Incomplete SQL function: " + name);
  return tail.slice(0, end + opening[1].length) + ";";
}
beforeAll(async () => {
  try {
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
      newDisposableClient = () =>
        postgres({
          host: temporary,
          port: 5432,
          database: "postgres",
          username: "postgres",
          max: 1,
          connect_timeout: 1,
          onnotice: () => {},
          debug: (_connection, query) => {
            if (!/^\s*(?:begin|commit|rollback)\b/i.test(query)) lastFixtureQuery = query;
          },
        });
      db = newDisposableClient();
    } else {
      if (process.platform === "darwin" && !existsSync(docker))
        throw Error("Docker Desktop is required for mandatory SQL permission tests.");
      endpoint = execFileSync(
        docker,
        ["context", "inspect", "--format", "{{.Endpoints.docker.Host}}"],
        { encoding: "utf8", timeout: 10000 },
      ).trim();
      if (!endpoint.startsWith("unix://"))
        throw Error("Only a local Unix Docker socket is allowed.");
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
      newDisposableClient = () =>
        postgres({
          host: "127.0.0.1",
          port: Number(mapped.split(":")[1]),
          database: "techerp_permission_ci",
          username: "postgres",
          password,
          max: 1,
          connect_timeout: 1,
          onnotice: () => {},
          debug: (_connection, query) => {
            if (!/^\s*(?:begin|commit|rollback)\b/i.test(query)) lastFixtureQuery = query;
          },
        });
      db = newDisposableClient();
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
    ALTER TABLE techerp_api.subject_sessions ADD PRIMARY KEY(txid);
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
    CREATE TABLE legal_entities(id uuid PRIMARY KEY,workspace_id uuid,name text,cnpj text,created_by uuid,is_default boolean DEFAULT false,active boolean DEFAULT true);
    CREATE TABLE contract_legacy_discards(contract_id uuid);
    ALTER TABLE companies ADD COLUMN name text,ADD COLUMN cnpj text,ADD COLUMN deleted_at timestamptz;
    ALTER TABLE deals ADD COLUMN deleted_at timestamptz,ADD COLUMN legal_entity_id uuid,ADD COLUMN company_id uuid;
    ALTER TABLE contracts ADD COLUMN number text,ADD COLUMN counterparty_contact_id uuid,ADD COLUMN counterparty_kind text NOT NULL DEFAULT 'company',
      ADD COLUMN hiring_person_id uuid,ADD COLUMN created_at timestamptz DEFAULT now(),ADD COLUMN updated_at timestamptz DEFAULT now();
    CREATE TABLE work_resource_catalog(resource text PRIMARY KEY,table_name name,responsible_columns text[],parent_column name,parent_resource text,shared boolean);
    INSERT INTO work_resource_catalog VALUES('techservice.services','services',ARRAY['assigned_to','owner_id'],NULL,NULL,false);
    CREATE TABLE projects(id uuid PRIMARY KEY,workspace_id uuid,service_id uuid,contract_id uuid,name text);
    CREATE TABLE project_tasks(id uuid PRIMARY KEY,workspace_id uuid,project_id uuid);
    CREATE TABLE project_milestones(id uuid PRIMARY KEY,workspace_id uuid,project_id uuid);
    CREATE TABLE project_measurements(id uuid PRIMARY KEY,workspace_id uuid,project_id uuid,contract_id uuid);
    CREATE TABLE project_billing_configs(id uuid DEFAULT gen_random_uuid(),service_id uuid,status text,valid_from date,valid_to date);
    GRANT SELECT,INSERT,UPDATE ON projects,project_billing_configs TO authenticated;
    CREATE TABLE contract_events(workspace_id uuid,contract_id uuid,actor_id uuid,event_type text,payload jsonb);
    CREATE TABLE financial_entries(id uuid DEFAULT gen_random_uuid(),workspace_id uuid,owner_id uuid,assigned_to uuid,direction financial_direction,
      origin_type text,origin_id uuid,contract_id uuid,service_id uuid,counterparty_company_id uuid,description text,
      amount numeric(14,2),currency text,competence_date date,due_date date,status text,external_ref text,
      installment_number int,installment_total int,notes text,metadata jsonb);
    ALTER TABLE financial_entries ADD PRIMARY KEY(id),ADD COLUMN legal_entity_id uuid,ADD COLUMN counterparty_legal_entity_id uuid,
      ADD COLUMN project_id uuid,ADD COLUMN paid_amount numeric DEFAULT 0,ADD COLUMN parent_entry_id uuid,
      ADD COLUMN created_at timestamptz DEFAULT now(),ADD COLUMN updated_at timestamptz DEFAULT now(),
      ADD COLUMN category_id uuid,ADD COLUMN payment_method text;
    CREATE TABLE financial_payments(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),entry_id uuid,workspace_id uuid,created_by uuid,amount numeric,bank_account_id uuid);
    CREATE TABLE financial_entry_allocations(id uuid PRIMARY KEY,entry_id uuid,amount numeric,cost_center_id uuid);
    CREATE TABLE hiring_payable_installments(financial_entry_id uuid);
    CREATE TABLE hiring_payable_reconciliations(financial_entry_id uuid,decision text);
    CREATE TABLE project_measurement_financial_links(financial_entry_id uuid,active boolean);
    CREATE TABLE workflows(id uuid PRIMARY KEY,workspace_id uuid,owner_id uuid,execution_user_id uuid,enabled boolean,status text,published_version integer);
    -- Parser scaffolds for inactive SDR branches in the canonical authorizer;
    -- no SDR behavior/permission is simulated by this bounded worker fixture.
    CREATE TABLE service_agent_sessions(enrollment_id uuid);
    CREATE TABLE sdr_enrollments(id uuid,workspace_id uuid,playbook_id uuid,conversation_id uuid,opted_out_at timestamptz);
    CREATE TABLE sdr_playbooks(id uuid,workspace_id uuid,enabled boolean);
    CREATE TABLE whatsapp_conversations(id uuid,workspace_id uuid,ai_owner text);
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
    ALTER TABLE contracts ENABLE ROW LEVEL SECURITY;
    GRANT SELECT ON contracts TO authenticated;
      ALTER TABLE companies ENABLE ROW LEVEL SECURITY;
      GRANT SELECT ON companies TO authenticated;
    INSERT INTO work_resource_catalog VALUES('techcontracts.contracts','contracts',ARRAY['assigned_to','owner_id'],NULL,NULL,false);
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
      ["0222_order4_sales_prepare.sql", "sales_access_context"],
      ["0210_finance_core_actions.sql", "finance_access_context"],
      ["0210_finance_core_actions.sql", "finance_context_access"],
      ["0210_finance_core_actions.sql", "finance_scope_access"],
      ["0210_finance_core_actions.sql", "finance_context_entry_access"],
      ["0210_finance_core_actions.sql", "finance_entry_access"],
      ["0210_finance_core_actions.sql", "finance_context_payment_access"],
      ["0210_finance_core_actions.sql", "finance_payment_access"],
      ["0210_finance_core_actions.sql", "finance_lock_payment_entry"],
      ["0214_finance_business_prepare.sql", "finance_business_access"],
      ["0211_finance_core_activation.sql", "finance_core_guard"],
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
    // Real canonical authorization/writer branch used by P13. Notification /
    // Inbox decorators added later are outside this bounded contract-source
    // fixture and remain covered by their unchanged global PostgreSQL suites.
    await db.unsafe(
      sourceFunction(
        "drizzle/migrations/0222_order4_sales_prepare.sql",
        "sales_record_access",
        true,
      ),
    );
    for (const [file, name] of [
      ["0179_techprojects_cycle6_api_offline_ops.sql", "techerp_api.leave"],
      ["0222_order4_sales_prepare.sql", "techerp_api.sales_worker_check"],
      ["0258_service_agent_queue.sql", "sales_worker_authorize"],
      ["0222_order4_sales_prepare.sql", "techerp_api.sales_workflow_record"],
      ["0222_order4_sales_prepare.sql", "sales_workflow_record"],
    ])
      await db.unsafe(sourceFunction("drizzle/migrations/" + file, name));
    await db.unsafe(`
      ALTER FUNCTION techerp_api.leave() OWNER TO techerp_api_subject;
      ALTER FUNCTION techerp_api.sales_worker_check(text,uuid,uuid,uuid,jsonb) OWNER TO techerp_api_subject;
      ALTER FUNCTION techerp_api.sales_workflow_record(uuid,uuid,uuid,text,text,uuid,jsonb) OWNER TO techerp_api_subject;
      REVOKE ALL ON FUNCTION techerp_api.leave(),techerp_api.sales_worker_check(text,uuid,uuid,uuid,jsonb),techerp_api.sales_workflow_record(uuid,uuid,uuid,text,text,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
      GRANT EXECUTE ON FUNCTION techerp_api.sales_worker_check(text,uuid,uuid,uuid,jsonb),techerp_api.sales_workflow_record(uuid,uuid,uuid,text,text,uuid,jsonb) TO postgres;
      REVOKE ALL ON FUNCTION public.sales_worker_authorize(text,uuid,jsonb),public.sales_workflow_record(uuid,text,text,uuid,jsonb,integer) FROM PUBLIC,anon,authenticated;
      GRANT EXECUTE ON FUNCTION public.sales_worker_authorize(text,uuid,jsonb),public.sales_workflow_record(uuid,text,text,uuid,jsonb,integer) TO service_role;
      INSERT INTO sales_resource_catalog VALUES('workflows','system.workflows',ARRAY['owner_id'],false,NULL,NULL,'id');
      ALTER TABLE workflows ENABLE ROW LEVEL SECURITY;
      GRANT SELECT ON workflows,legal_entities TO authenticated;
      ALTER TABLE legal_entities ENABLE ROW LEVEL SECURITY;
      CREATE POLICY workflow_view ON workflows FOR SELECT TO authenticated USING(sales_context_access((SELECT work_access_context()),workspace_id,'system.workflows','view',ARRAY[owner_id]));
      CREATE POLICY legal_entity_view ON legal_entities FOR SELECT TO authenticated USING(finance_business_access((SELECT finance_access_context()),workspace_id,'legal_entities','view',created_by));
    `);
    await db.unsafe(`
    CREATE POLICY service_view ON services FOR SELECT TO authenticated USING(work_row_access('techservice.services',to_jsonb(services),'view'));
    CREATE POLICY service_create ON services FOR INSERT TO authenticated WITH CHECK(work_row_access('techservice.services',to_jsonb(services),'create'));
    CREATE POLICY service_update ON services FOR UPDATE TO authenticated USING(work_row_access('techservice.services',to_jsonb(services),'update')) WITH CHECK(work_row_access('techservice.services',to_jsonb(services),'update'));
    CREATE POLICY service_delete ON services FOR DELETE TO authenticated USING(work_row_access('techservice.services',to_jsonb(services),'delete'));
    CREATE POLICY deal_view ON deals FOR SELECT TO authenticated USING(sales_context_access((SELECT work_access_context()),workspace_id,'techsales.deals','view',ARRAY[coalesce(assigned_to,owner_id)]));
    CREATE POLICY contract_view ON contracts FOR SELECT TO authenticated USING(work_row_access('techcontracts.contracts',to_jsonb(contracts),'view'));
      CREATE POLICY company_view ON companies FOR SELECT TO authenticated USING(sales_context_access((SELECT work_access_context()),workspace_id,'techsales.companies','view',ARRAY[coalesce(assigned_to,owner_id)]));
    CREATE TRIGGER zzzz_work_structure_guard BEFORE INSERT OR UPDATE ON services FOR EACH ROW EXECUTE FUNCTION work_structure_guard('techservice.services');
    CREATE TRIGGER zzzz_work_service_billing_guard BEFORE INSERT OR UPDATE ON services FOR EACH ROW EXECUTE FUNCTION work_service_billing_guard();
    CREATE TRIGGER cnpj_active_legal_entity_id BEFORE INSERT OR UPDATE OF legal_entity_id,workspace_id ON services FOR EACH ROW EXECUTE FUNCTION record_legal_entity_guard('legal_entity_id');
    CREATE TRIGGER trg_sync_responsible BEFORE INSERT OR UPDATE ON services FOR EACH ROW EXECUTE FUNCTION sync_responsible_columns();
    CREATE TRIGGER legacy_discard_link BEFORE INSERT OR UPDATE ON services FOR EACH ROW EXECUTE FUNCTION contract_legacy_discard_link_guard('contract_id');
    REVOKE ALL ON FUNCTION service_bill_checked(uuid,text,date),service_activate_with_terms(uuid,date,jsonb),service_execution_complete(uuid,date,text) FROM PUBLIC,anon;
    GRANT EXECUTE ON FUNCTION service_bill_checked(uuid,text,date),service_activate_with_terms(uuid,date,jsonb),service_execution_complete(uuid,date,text) TO authenticated;
    GRANT EXECUTE ON FUNCTION service_bill_checked(uuid,text,date) TO service_role;
    ALTER TABLE financial_entries ENABLE ROW LEVEL SECURITY;
    ALTER TABLE financial_payments ENABLE ROW LEVEL SECURITY;
    GRANT SELECT,INSERT,UPDATE ON financial_entries TO authenticated;
    GRANT SELECT,INSERT,DELETE ON financial_payments TO authenticated;
    CREATE TRIGGER zzz_finance_core_guard BEFORE INSERT OR UPDATE OR DELETE ON financial_entries FOR EACH ROW EXECUTE FUNCTION finance_core_guard();
    CREATE TRIGGER zzz_finance_core_guard BEFORE INSERT OR UPDATE OR DELETE ON financial_payments FOR EACH ROW EXECUTE FUNCTION finance_core_guard();
  `);
    const financePolicies = readFileSync(
      "drizzle/migrations/0211_finance_core_activation.sql",
      "utf8",
    );
    for (const prefix of [
      "CREATE POLICY finance_view ON public.financial_entries",
      "CREATE POLICY finance_create ON public.financial_entries",
      "CREATE POLICY finance_update ON public.financial_entries",
      "CREATE POLICY finance_view ON public.financial_payments",
      "CREATE POLICY finance_create ON public.financial_payments",
      "CREATE POLICY finance_delete ON public.financial_payments",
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
      await tx.unsafe(
        readFileSync("drizzle/migrations/0502_service_contract_association.sql", "utf8"),
      );
      await tx.unsafe(
        readFileSync("drizzle/migrations/0503_financial_contract_reconciliation.sql", "utf8"),
      );
    });
    const [after] = await db`select contract_service_commercial_signature_hash(${IDs[2]}) hash`;
    expect(after.hash).toBe(before.hash);
    for (const key of NORMAL)
      await db`insert into permissions(key,module,resource,action,scope,label_pt,is_system) values(${key},'techservice','services',${key.includes(".create.") ? "create" : key.includes(".update.") ? "update" : key.includes(".delete.") ? "delete" : key.includes(".manage.") ? "manage" : "view"},${key.endsWith(".workspace") ? "workspace" : "own"},${key},true) on conflict do nothing`;
    await db`insert into permissions(key,module,resource,action,scope,label_pt,is_system)values(${CONTRACT_VIEW},'techcontracts','contracts','view','workspace','Read contracts',true)on conflict do nothing`;
    await db`insert into permissions(key,module,resource,action,scope,label_pt,is_system)values(${COMPANY_VIEW},'techsales','companies','view','workspace','Read companies',true)on conflict do nothing`;
    for (const action of ["view", "update", "create"])
      await db`insert into permissions(key,module,resource,action,scope,label_pt,is_system)values(${"techfinance.entries." + action + ".own"},'techfinance','entries',${action},'own',${action},true)on conflict do nothing`;
    await db`insert into permissions(key,module,resource,action,scope,label_pt,is_system)values
      ('system.workflows.view.workspace','system','workflows','view','workspace','View workflows',true),
      ('system.workflows.manage.workspace','system','workflows','manage','workspace','Execute workflows',true),
      ('techfinance.legal_entities.view.workspace','techfinance','legal_entities','view','workspace','View own legal entities',true)on conflict do nothing`;
    await db`insert into companies(id,workspace_id,owner_id,name)values(${COMPANY_A},${W},${U},'Synthetic customer A'),(${COMPANY_B},${W},${U},'Synthetic supplier B')`;
    await db`insert into deals(id,workspace_id,owner_id,company_id,legal_entity_id)values(${ASSOCIATION_DEAL},${W},${U},${COMPANY_A},'70000000-0000-4000-8000-000000000001')`;
    await db`insert into contracts(id,workspace_id,owner_id,role,title,status,signed_at,legal_entity_id,contracting_legal_entity_id,counterparty_company_id,body_html,total_value,number)values
    (${ASSOCIATION_CONTRACT},${W},${U},'provider','Synthetic signed sales contract','active',now(),'70000000-0000-4000-8000-000000000001','70000000-0000-4000-8000-000000000001',${COMPANY_A},'Existing signed scope',999,'QA-SALE'),
    (${PURCHASE_CONTRACT},${W},${U},'client','Synthetic supplier purchase contract','active',now(),'70000000-0000-4000-8000-000000000001','70000000-0000-4000-8000-000000000001',${COMPANY_B},'Independent supplier scope',170,'QA-BUY'),
    (${OTHER_COMPANY_CONTRACT},${W},${U},'provider','Synthetic other customer contract','active',now(),'70000000-0000-4000-8000-000000000001','70000000-0000-4000-8000-000000000001',${COMPANY_B},'Different customer',777,'QA-OTHER')`;
  } catch (error) {
    const detail = error as Record<string, unknown>;
    const localQa = "../outputs/service-contract-reconciliation-package13-2026-11-29/qa";
    if (existsSync(localQa))
      writeFileSync(
        join(localQa, "postgres-p13-setup-" + process.pid + ".json"),
        JSON.stringify(
          {
            message: detail["message"],
            code: detail["code"],
            position: detail["position"],
            internalQuery: detail["internal_query"],
            internalPosition: detail["internal_position"],
            where: detail["where"],
            query: detail["query"],
            lastFixtureQuery,
          },
          null,
          2,
        ),
      );
    console.error(
      "Disposable SQL setup failed",
      JSON.stringify({
        message: detail["message"],
        code: detail["code"],
        position: detail["position"],
        internalQuery: detail["internal_query"],
        where: detail["where"],
        queryStart: lastFixtureQuery.slice(0, 3000),
        queryEnd: lastFixtureQuery.slice(-5000),
      }),
    );
    throw error;
  }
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
    extraKeys?: string[];
    deniedKeys?: string[];
  } = {},
) {
  const rollback = new Error("fixture rollback");
  try {
    await db.begin(async (tx) => {
      if (options.foreign) await tx`update profiles set active_workspace_id=${B} where id=${U}`;
      if (options.inactive)
        await tx`update workspace_members set status='inactive' where workspace_id=${W} and user_id=${U}`;
      for (const key of [
        ...NORMAL,
        ...(options.missing ? [] : SPECIAL),
        ...(options.extraKeys ?? []),
      ])
        await tx`insert into job_role_permission_overrides(workspace_id,role_id,permission_key,effect)values(${W},${R},${key},${(options.deny && SPECIAL.includes(key)) || options.deniedKeys?.includes(key) ? "deny" : "grant"})`;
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
      where n.nspname='services_private' and pg_get_userbyid(p.proowner)='techerp_api_subject'
      and p.proname in('visible_service','visible_deal','insert_service','start_service')) writer_owned_functions`;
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

function associationActor(fn: (tx: Tx) => Promise<void>, deniedKeys: string[] = []) {
  return actor(fn, { extraKeys: [ASSOCIATION_KEY, CONTRACT_VIEW], deniedKeys });
}
async function associate(
  tx: Tx,
  service: string,
  contract = ASSOCIATION_CONTRACT,
  request = randomUUID(),
  why = reason,
) {
  return (
    await tx`select service_contract_associate(${service},${contract},${request},${why}) result`
  )[0].result;
}
async function associationContext(tx: Tx, service: string) {
  return (await tx`select service_contract_association_context(${service}) result`)[0].result;
}

it("preserves standalone execution safeguards while completing only the project contract reference", async () =>
  associationActor(async (tx) => {
    const { service } = await create(tx, { deal_id: ASSOCIATION_DEAL });
    await associate(tx, service.id);
    await tx.unsafe("RESET ROLE");
    await tx.unsafe(`
      ALTER TABLE projects ADD COLUMN owner_id uuid,ADD COLUMN assigned_to uuid,ADD COLUMN role contract_role,ADD COLUMN company_id uuid;
      ALTER TABLE project_tasks ADD COLUMN list_id uuid;
      CREATE TABLE project_lists(id uuid PRIMARY KEY,workspace_id uuid,project_id uuid);
      INSERT INTO work_resource_catalog VALUES('techprojects.projects','projects',ARRAY['assigned_to','owner_id'],NULL,NULL,false);
      ALTER TABLE projects ENABLE ROW LEVEL SECURITY;
      CREATE POLICY reference_view ON projects FOR SELECT TO authenticated USING(work_record_access('techprojects.projects',id,'view'));
      CREATE POLICY reference_update ON projects FOR UPDATE TO authenticated USING(work_record_access('techprojects.projects',id,'update')) WITH CHECK(work_record_access('techprojects.projects',id,'update'));
    `);
    await tx.unsafe(
      readFileSync("drizzle/migrations/0536_project_reference_regularization.sql", "utf8"),
    );
    const project = randomUUID();
    await tx`insert into projects(id,workspace_id,owner_id,role,company_id) select ${project},${W},${U},role,counterparty_company_id from contracts where id=${ASSOCIATION_CONTRACT}`;
    for (const action of ["view", "update"]) {
      const key = "techprojects.projects." + action + ".workspace";
      await tx`insert into permissions(key,module,resource,action,scope) values(${key},'techprojects','projects',${action},'workspace') on conflict do nothing`;
      await tx`insert into job_role_permission_overrides(workspace_id,role_id,permission_key,effect) values(${W},${R},${key},'grant')`;
    }
    const before = (
      await tx`select md5(to_jsonb(s)::text) service_hash,(select md5(to_jsonb(c)::text) from contracts c where c.id=${ASSOCIATION_CONTRACT}) contract_hash from services s where s.id=${service.id}`
    )[0];
    await tx.unsafe("SET LOCAL ROLE authenticated");
    await expect(
      tx.savepoint(
        (sp) =>
          sp`select project_regularize_references(${project},${ASSOCIATION_CONTRACT},${service.id},null,null)`,
      ),
    ).rejects.toMatchObject({ code: "23514" });
    expect((await tx`select contract_id,service_id from projects where id=${project}`)[0]).toEqual({
      contract_id: null,
      service_id: null,
    });
    expect(await tx`select id from project_reference_events`).toHaveLength(0);
    await tx`select project_regularize_references(${project},${ASSOCIATION_CONTRACT},null,null,null)`;
    expect((await tx`select contract_id,service_id from projects where id=${project}`)[0]).toEqual({
      contract_id: ASSOCIATION_CONTRACT,
      service_id: null,
    });
    await tx.unsafe("RESET ROLE");
    const after = (
      await tx`select md5(to_jsonb(s)::text) service_hash,(select md5(to_jsonb(c)::text) from contracts c where c.id=${ASSOCIATION_CONTRACT}) contract_hash from services s where s.id=${service.id}`
    )[0];
    expect(after).toEqual(before);
    expect((await tx`select count(*)::int n from financial_entries`)[0].n).toBe(0);
  }));

it("Service contract association allows authorized member", async () =>
  associationActor(async (tx) => {
    const { service } = await create(tx, { deal_id: ASSOCIATION_DEAL });
    expect(await associationContext(tx, service.id)).toEqual({
      linked: false,
      association: null,
      canManage: true,
    });
    expect(await associate(tx, service.id)).toMatchObject({
      linked: true,
      canManage: false,
      duplicate: false,
      association: {
        id: service.id,
        reason,
        contract: { id: ASSOCIATION_CONTRACT, role: "provider", status: "active" },
      },
    });
  }));
it("Service contract association rejects missing permission", async () =>
  actor(
    async (tx) => {
      const { service } = await create(tx);
      expect((await associationContext(tx, service.id)).canManage).toBe(false);
      await expect(associate(tx, service.id)).rejects.toMatchObject({ code: "42501" });
    },
    { extraKeys: [CONTRACT_VIEW] },
  ));
it("Service contract association rejects explicit deny", async () =>
  associationActor(
    async (tx) => {
      const { service } = await create(tx);
      expect((await associationContext(tx, service.id)).canManage).toBe(false);
      await expect(associate(tx, service.id)).rejects.toMatchObject({ code: "42501" });
    },
    [ASSOCIATION_KEY],
  ));
it("Service contract association rejects foreign workspace", async () =>
  associationActor(async (tx) => {
    const { service } = await create(tx);
    await tx.unsafe("RESET ROLE");
    await tx`update profiles set active_workspace_id=${B} where id=${U}`;
    await tx.unsafe("SET LOCAL ROLE authenticated");
    await expect(associate(tx, service.id)).rejects.toMatchObject({ code: "42501" });
  }));
it("Service contract association rejects inactive member", async () =>
  associationActor(async (tx) => {
    const { service } = await create(tx);
    await tx.unsafe("RESET ROLE");
    await tx`update workspace_members set status='inactive' where workspace_id=${W} and user_id=${U}`;
    await tx.unsafe("SET LOCAL ROLE authenticated");
    await expect(associate(tx, service.id)).rejects.toMatchObject({ code: "42501" });
  }));
it("preserves completed execution, original rows, signature hash and zero generated Finance after association", async () =>
  associationActor(async (tx) => {
    const { service } = await create(tx, { deal_id: ASSOCIATION_DEAL });
    await start(tx, service.id);
    await tx`select service_execution_complete(${service.id},'2026-01-02',${reason})`;
    const execution = (await tx`select service_execution_context(${service.id}) v`)[0].v;
    await tx.unsafe("RESET ROLE");
    const [before] = await tx`select
      (select md5(to_jsonb(s)::text) from services s where id=${service.id}) service_hash,
      (select md5(to_jsonb(c)::text) from contracts c where id=${ASSOCIATION_CONTRACT}) contract_hash,
      contract_service_commercial_signature_hash(${ASSOCIATION_CONTRACT}) signature_hash`;
    await tx.unsafe("SET LOCAL ROLE authenticated");
    const request = randomUUID();
    expect((await associate(tx, service.id, ASSOCIATION_CONTRACT, request)).duplicate).toBe(false);
    expect((await associate(tx, service.id, ASSOCIATION_CONTRACT, request)).duplicate).toBe(true);
    expect((await tx`select service_execution_context(${service.id}) v`)[0].v).toEqual(execution);
    await expect(
      tx.savepoint((sp) => associate(sp, service.id, OTHER_COMPANY_CONTRACT, request)),
    ).rejects.toMatchObject({ code: "23514" });
    await expect(
      tx.savepoint((sp) => associate(sp, service.id, ASSOCIATION_CONTRACT, randomUUID())),
    ).rejects.toMatchObject({ code: "23514" });
    await expect(
      tx.savepoint(
        (sp) => sp`update services set contract_id=${ASSOCIATION_CONTRACT} where id=${service.id}`,
      ),
    ).rejects.toMatchObject({ code: "42501" });
    await tx.unsafe("RESET ROLE");
    const [after] = await tx`select
      (select md5(to_jsonb(s)::text) from services s where id=${service.id}) service_hash,
      (select md5(to_jsonb(c)::text) from contracts c where id=${ASSOCIATION_CONTRACT}) contract_hash,
      contract_service_commercial_signature_hash(${ASSOCIATION_CONTRACT}) signature_hash`;
    expect(after).toEqual(before);
    expect((await tx`select count(*)::int n from financial_entries`)[0].n).toBe(0);
    await expect(
      tx.savepoint(
        (sp) =>
          sp`update services_private.contract_associations set reason='Replacing immutable trace' where service_id=${service.id}`,
      ),
    ).rejects.toMatchObject({ code: "42501" });
  }));
it("checks party, own CNPJ and current origin client without transferring sale data to a purchase", async () =>
  associationActor(async (tx) => {
    const sale = (await create(tx, { deal_id: ASSOCIATION_DEAL })).service;
    await expect(
      tx.savepoint((sp) => associate(sp, sale.id, PURCHASE_CONTRACT)),
    ).rejects.toMatchObject({ code: "23514" });
    await expect(
      tx.savepoint((sp) => associate(sp, sale.id, OTHER_COMPANY_CONTRACT)),
    ).rejects.toMatchObject({ code: "23514" });
    const purchase = (await create(tx, { role: "client" })).service;
    const result = await associate(tx, purchase.id, PURCHASE_CONTRACT);
    expect(result.association.contract).toMatchObject({ id: PURCHASE_CONTRACT, role: "client" });
    expect(JSON.stringify(result)).not.toMatch(
      /unit_price|total_value|payment_terms|originDealId|customer A/,
    );
    await tx.unsafe("RESET ROLE");
    await tx`insert into legal_entities(id,workspace_id,name,cnpj,active)values('70000000-0000-4000-8000-000000000099',${W},'Different own issuer','00000000000099',true)`;
    await tx`update contracts set contracting_legal_entity_id='70000000-0000-4000-8000-000000000099' where id=${ASSOCIATION_CONTRACT}`;
    await tx.unsafe("SET LOCAL ROLE authenticated");
    await expect(tx.savepoint((sp) => associate(sp, sale.id))).rejects.toMatchObject({
      code: "23514",
    });
    expect(await associationContext(tx, sale.id)).toMatchObject({ linked: false });
  }));
it("does not leak association target or reason after current target RLS or audience changes", async () =>
  associationActor(async (tx) => {
    // Policy exists before any cached helper plan. Runtime revocation changes
    // scope data, as real role/team/restricted-visibility rules do.
    await tx.unsafe("RESET ROLE");
    await tx.unsafe(
      "CREATE TABLE p13_contract_scope(contract_id uuid PRIMARY KEY,visible boolean);GRANT SELECT ON p13_contract_scope TO authenticated",
    );
    await tx`insert into p13_contract_scope values(${ASSOCIATION_CONTRACT},true)`;
    await tx.unsafe(`CREATE POLICY p13_contract_hidden ON contracts AS RESTRICTIVE FOR SELECT TO authenticated
      USING(id<>'${ASSOCIATION_CONTRACT}' OR EXISTS(SELECT 1 FROM p13_contract_scope gate WHERE gate.contract_id=contracts.id AND gate.visible))`);
    await tx.unsafe("SET LOCAL ROLE authenticated");
    const { service } = await create(tx, { deal_id: ASSOCIATION_DEAL });
    await associate(tx, service.id);
    await tx.unsafe("RESET ROLE");
    await tx`update p13_contract_scope set visible=false where contract_id=${ASSOCIATION_CONTRACT}`;
    await tx.unsafe("SET LOCAL ROLE authenticated");
    const hiddenContext = await associationContext(tx, service.id);
    const callerRows = await tx`select id from contracts where id=${ASSOCIATION_CONTRACT}`;
    await tx.unsafe("RESET ROLE");
    const [rlsProof] =
      await tx`select services_private.association_contract_visible(${ASSOCIATION_CONTRACT}) helper_visible,
      (select pg_get_userbyid(proowner) from pg_proc where oid='services_private.association_contract_visible(uuid)'::regprocedure) helper_owner,
      (select pg_get_expr(polqual,polrelid) from pg_policy where polname='p13_contract_hidden') policy`;
    await tx.unsafe("SET LOCAL ROLE authenticated");
    expect(hiddenContext, JSON.stringify({ hiddenContext, callerRows, rlsProof })).toEqual({
      linked: true,
      association: null,
      canManage: false,
    });
    await expect(
      tx.savepoint((sp) => sp`select contract_later_service_associations(${ASSOCIATION_CONTRACT})`),
    ).rejects.toMatchObject({ code: "42501" });
    await tx.unsafe("RESET ROLE");
    await tx`update p13_contract_scope set visible=true where contract_id=${ASSOCIATION_CONTRACT}`;
    await tx`update contracts set role='client' where id=${ASSOCIATION_CONTRACT}`;
    await tx.unsafe("SET LOCAL ROLE authenticated");
    expect(await associationContext(tx, service.id)).toEqual({
      linked: true,
      association: null,
      canManage: false,
    });
    expect(
      (await tx`select contract_later_service_associations(${ASSOCIATION_CONTRACT}) v`)[0].v,
    ).toEqual({ available: true, rows: [] });
    await tx.unsafe("RESET ROLE");
    await tx`update contracts set role='provider' where id=${ASSOCIATION_CONTRACT}`;
    await tx`update deals set company_id=${COMPANY_B} where id=${ASSOCIATION_DEAL}`;
    await tx.unsafe("SET LOCAL ROLE authenticated");
    expect(await associationContext(tx, service.id)).toEqual({
      linked: true,
      association: null,
      canManage: false,
    });
  }));
it("returns finite bounded candidates and a permission-aware reverse operational list", async () =>
  associationActor(async (tx) => {
    const { service } = await create(tx, { deal_id: ASSOCIATION_DEAL });
    const candidates = (await tx`select service_contract_candidates(${service.id},'QA-SALE') v`)[0]
      .v;
    expect(candidates).toHaveLength(1);
    expect(Object.keys(candidates[0]).sort()).toEqual(["id", "label", "role", "status"]);
    await associate(tx, service.id);
    const reverse = (
      await tx`select contract_later_service_associations(${ASSOCIATION_CONTRACT}) v`
    )[0].v;
    expect(reverse).toEqual({
      available: true,
      rows: [{ id: service.id, name: fields.name, status: "pending" }],
    });
    await tx.unsafe("RESET ROLE");
    await tx`update job_role_permission_overrides set effect='deny' where workspace_id=${W} and role_id=${R} and permission_key='techservice.services.view.own'`;
    await tx.unsafe("SET LOCAL ROLE authenticated");
    expect(
      (await tx`select contract_later_service_associations(${ASSOCIATION_CONTRACT}) v`)[0].v,
    ).toEqual({ available: false, rows: [] });
  }));
it("rejects cancelled or discarded targets, readonly operations and invalid reasons atomically", async () =>
  associationActor(async (tx) => {
    const { service } = await create(tx);
    await expect(
      tx.savepoint((sp) => associate(sp, service.id, ASSOCIATION_CONTRACT, randomUUID(), "short")),
    ).rejects.toMatchObject({ code: "22023" });
    await tx.unsafe("RESET ROLE");
    await tx`update contracts set status='cancelled' where id=${ASSOCIATION_CONTRACT}`;
    await tx.unsafe("SET LOCAL ROLE authenticated");
    await expect(tx.savepoint((sp) => associate(sp, service.id))).rejects.toMatchObject({
      code: "23514",
    });
    await tx.unsafe("RESET ROLE");
    await tx`update contracts set status='active' where id=${ASSOCIATION_CONTRACT}`;
    await tx`insert into contract_legacy_discards(contract_id)values(${ASSOCIATION_CONTRACT})`;
    await tx.unsafe("SET LOCAL ROLE authenticated");
    await expect(tx.savepoint((sp) => associate(sp, service.id))).rejects.toMatchObject({
      code: "23514",
    });
    await tx.unsafe("RESET ROLE");
    expect(
      (await tx`select count(*)::int n from services_private.contract_associations`)[0].n,
    ).toBe(0);
    await tx`insert into view_as_sessions(session_id,mode)values('90000000-0000-4000-8000-000000000099','role')`;
    await tx`select set_config('request.jwt.claims',${JSON.stringify({ sub: U, role: "authenticated", session_id: "90000000-0000-4000-8000-000000000099" })},true)`;
    await tx.unsafe("SET LOCAL ROLE authenticated");
    await expect(associate(tx, service.id)).rejects.toMatchObject({ code: "42501" });
  }));
it("honors restrictive service UPDATE and target SELECT RLS without writing either business row", async () =>
  associationActor(async (tx) => {
    const { service } = await create(tx);
    await tx.unsafe("RESET ROLE");
    await tx.unsafe(
      "CREATE POLICY p13_no_update ON services AS RESTRICTIVE FOR UPDATE TO authenticated USING(false)",
    );
    const [before] =
      await tx`select md5(to_jsonb(s)::text) hash from services s where id=${service.id}`;
    await tx.unsafe("SET LOCAL ROLE authenticated");
    await expect(tx.savepoint((sp) => associate(sp, service.id))).rejects.toMatchObject({
      code: "42501",
    });
    await tx.unsafe("RESET ROLE");
    expect(
      (await tx`select md5(to_jsonb(s)::text) hash from services s where id=${service.id}`)[0],
    ).toEqual(before);
    expect(
      (await tx`select count(*)::int n from services_private.contract_associations`)[0].n,
    ).toBe(0);
    await tx.unsafe("DROP POLICY p13_no_update ON services");
    await tx.unsafe(
      "CREATE POLICY p13_no_contract_view ON contracts AS RESTRICTIVE FOR SELECT TO authenticated USING(false)",
    );
    await tx.unsafe("SET LOCAL ROLE authenticated");
    await expect(tx.savepoint((sp) => associate(sp, service.id))).rejects.toMatchObject({
      code: "42501",
    });
    await tx.unsafe("RESET ROLE");
    expect(
      (await tx`select count(*)::int n from services_private.contract_associations`)[0].n,
    ).toBe(0);
    expect(
      (
        await tx`select has_schema_privilege('techerp_api_subject','services_private','CREATE') allowed`
      )[0].allowed,
    ).toBe(false);
    await tx.unsafe("SET LOCAL ROLE authenticated");
    await expect(
      tx.savepoint((sp) => sp`select * from services_private.contract_associations`),
    ).rejects.toMatchObject({ code: "42501" });
    await expect(
      tx.savepoint(
        (sp) => sp`select services_private.association_service_update_visible(${service.id})`,
      ),
    ).rejects.toMatchObject({ code: "42501" });
  }));
it("redacts a global purchase association when its individual counterparty changes", async () =>
  associationActor(async (tx) => {
    const { service } = await create(tx, { role: "client" });
    await tx.unsafe("RESET ROLE");
    const first = randomUUID(),
      second = randomUUID();
    await tx`insert into contacts(id,workspace_id)values(${first},${W}),(${second},${W})`;
    await tx`update contracts set counterparty_company_id=NULL,counterparty_kind='contact',counterparty_contact_id=${first} where id=${PURCHASE_CONTRACT}`;
    await tx.unsafe("SET LOCAL ROLE authenticated");
    expect((await associate(tx, service.id, PURCHASE_CONTRACT)).association.contract.id).toBe(
      PURCHASE_CONTRACT,
    );
    await tx.unsafe("RESET ROLE");
    await tx`update contracts set counterparty_contact_id=${second} where id=${PURCHASE_CONTRACT}`;
    await tx.unsafe("SET LOCAL ROLE authenticated");
    expect(await associationContext(tx, service.id)).toEqual({
      linked: true,
      association: null,
      canManage: false,
    });
    expect(
      (await tx`select contract_later_service_associations(${PURCHASE_CONTRACT}) v`)[0].v,
    ).toEqual({ available: true, rows: [] });
  }));
it("limits contract suggestions to twenty real authorized candidates", async () =>
  associationActor(async (tx) => {
    const { service } = await create(tx, { deal_id: ASSOCIATION_DEAL });
    await tx.unsafe("RESET ROLE");
    await tx`insert into contracts(id,workspace_id,owner_id,role,title,status,legal_entity_id,contracting_legal_entity_id,counterparty_company_id)
      select gen_random_uuid(),${W},${U},'provider','Bounded candidate '||n,'draft','70000000-0000-4000-8000-000000000001','70000000-0000-4000-8000-000000000001',${COMPANY_A} from generate_series(1,30)n`;
    await tx.unsafe("SET LOCAL ROLE authenticated");
    const rows = (
      await tx`select service_contract_candidates(${service.id},'Bounded candidate') v`
    )[0].v;
    expect(rows).toHaveLength(20);
    expect(
      rows.every(
        (row: Record<string, unknown>) =>
          Object.keys(row).sort().join(",") === "id,label,role,status",
      ),
    ).toBe(true);
    await expect(
      tx.savepoint(
        (sp) => sp`select service_contract_candidates(${service.id},${"x".repeat(161)})`,
      ),
    ).rejects.toMatchObject({ code: "22023" });
  }));

const FINANCE_RECONCILE = "techfinance.entries.reconcile_contract.workspace";
function financeActor(fn: (tx: Tx) => Promise<void>, missing = false, deny = false) {
  return actor(fn, {
    extraKeys: [
      "techfinance.entries.view.own",
      "techfinance.entries.update.own",
      CONTRACT_VIEW,
      ...(missing ? [] : [FINANCE_RECONCILE]),
    ],
    deniedKeys: deny ? [FINANCE_RECONCILE] : [],
  });
}
async function manualEntry(
  tx: Tx,
  patch: Record<string, string | number | boolean | null | Record<string, unknown>> = {},
) {
  const id = randomUUID();
  await tx.unsafe("RESET ROLE");
  await tx`insert into financial_entries(id,workspace_id,owner_id,direction,origin_type,description,amount,currency,competence_date,due_date,status,metadata,legal_entity_id,counterparty_company_id)
    values(${id},${W},${U},'receivable','manual','Existing manual receivable',999,'BRL','2026-01-01','2026-01-30','open','{}','70000000-0000-4000-8000-000000000001',${COMPANY_A})`;
  if (Object.keys(patch).length) {
    await tx.unsafe(
      "update financial_entries set " +
        Object.keys(patch)
          .map((key, index) => '"' + key + '"=$' + (index + 1))
          .join(",") +
        " where id=$" +
        (Object.keys(patch).length + 1),
      [
        ...Object.values(patch).map((value) =>
          typeof value === "object" && value !== null ? JSON.stringify(value) : value,
        ),
        id,
      ],
    );
  }
  await tx.unsafe("SET LOCAL ROLE authenticated");
  return id;
}
async function reconcile(
  tx: Tx,
  entry: string,
  contract = ASSOCIATION_CONTRACT,
  service: string | null = null,
  request = randomUUID(),
  why = reason,
) {
  return (
    await tx`select finance_contract_reconcile(${entry},${contract},${service},${request},${why}) result`
  )[0].result;
}

it("Financial contract reconciliation allows authorized member", async () =>
  financeActor(async (tx) => {
    const entry = await manualEntry(tx);
    expect(await reconcile(tx, entry)).toMatchObject({
      linked: true,
      duplicate: false,
      canManage: false,
      association: {
        id: entry,
        contract: { id: ASSOCIATION_CONTRACT, role: "provider" },
        service: null,
        reason,
      },
    });
  }));
it("Financial contract reconciliation rejects missing permission", async () =>
  financeActor(async (tx) => {
    const entry = await manualEntry(tx);
    await expect(reconcile(tx, entry)).rejects.toMatchObject({ code: "42501" });
  }, true));
it("Financial contract reconciliation rejects explicit deny", async () =>
  financeActor(
    async (tx) => {
      const entry = await manualEntry(tx);
      await expect(reconcile(tx, entry)).rejects.toMatchObject({ code: "42501" });
    },
    false,
    true,
  ));
it("Financial contract reconciliation rejects foreign workspace", async () =>
  financeActor(async (tx) => {
    const entry = await manualEntry(tx);
    await tx.unsafe("RESET ROLE");
    await tx`update profiles set active_workspace_id=${B} where id=${U}`;
    await tx.unsafe("SET LOCAL ROLE authenticated");
    await expect(reconcile(tx, entry)).rejects.toMatchObject({ code: "42501" });
  }));
it("Financial contract reconciliation rejects inactive member", async () =>
  financeActor(async (tx) => {
    const entry = await manualEntry(tx);
    await tx.unsafe("RESET ROLE");
    await tx`update workspace_members set status='inactive' where workspace_id=${W} and user_id=${U}`;
    await tx.unsafe("SET LOCAL ROLE authenticated");
    await expect(reconcile(tx, entry)).rejects.toMatchObject({ code: "42501" });
  }));
it("allows a scoped company correction before reconciliation without repricing or changing payments", async () =>
  actor(
    async (tx) => {
      const entry = await manualEntry(tx, { paid_amount: 100, status: "partial" });
      await tx.unsafe("RESET ROLE");
      await tx`insert into financial_payments(entry_id,workspace_id,created_by,amount)values(${entry},${W},${U},100)`;
      const [before] =
        await tx`select amount,currency,due_date,paid_amount,status from financial_entries where id=${entry}`;
      const payments = await tx`select * from financial_payments where entry_id=${entry}`;
      await tx.unsafe("SET LOCAL ROLE authenticated");
      await tx`update financial_entries set counterparty_company_id=${COMPANY_B} where id=${entry}`;
      expect(
        (
          await tx`select amount,currency,due_date,paid_amount,status from financial_entries where id=${entry}`
        )[0],
      ).toEqual(before);
      expect((await reconcile(tx, entry, OTHER_COMPANY_CONTRACT)).linked).toBe(true);
      await expect(
        tx.savepoint(
          (sp) =>
            sp`update financial_entries set counterparty_company_id=${COMPANY_A} where id=${entry}`,
        ),
      ).rejects.toMatchObject({ code: "42501" });
      await tx.unsafe("RESET ROLE");
      expect(await tx`select * from financial_payments where entry_id=${entry}`).toEqual(payments);
    },
    {
      extraKeys: [
        "techfinance.entries.view.own",
        "techfinance.entries.update.own",
        COMPANY_VIEW,
        CONTRACT_VIEW,
        FINANCE_RECONCILE,
      ],
    },
  ));
it("rejects foreign and unreadable companies through the canonical invoker Finance guard", async () =>
  actor(
    async (tx) => {
      const entry = await manualEntry(tx),
        foreign = randomUUID();
      await tx.unsafe("RESET ROLE");
      await tx`insert into companies(id,workspace_id,owner_id,name)values(${foreign},${B},${U},'Foreign company')`;
      await tx.unsafe("SET LOCAL ROLE authenticated");
      await expect(
        tx.savepoint(
          (sp) =>
            sp`update financial_entries set counterparty_company_id=${foreign} where id=${entry}`,
        ),
      ).rejects.toMatchObject({ code: "23514" });
      await tx.unsafe("RESET ROLE");
      await tx.unsafe(
        `CREATE POLICY p13_hidden_company ON companies AS RESTRICTIVE FOR SELECT TO authenticated USING(id<>'${COMPANY_B}')`,
      );
      await tx.unsafe("SET LOCAL ROLE authenticated");
      await expect(
        tx.savepoint(
          (sp) =>
            sp`update financial_entries set counterparty_company_id=${COMPANY_B} where id=${entry}`,
        ),
      ).rejects.toMatchObject({ code: "23514" });
      expect(
        (await tx`select counterparty_company_id from financial_entries where id=${entry}`)[0]
          .counterparty_company_id,
      ).toBe(COMPANY_A);
    },
    { extraKeys: ["techfinance.entries.view.own", "techfinance.entries.update.own", COMPANY_VIEW] },
  ));

const WORKFLOW_KEYS = [
  FINANCE_RECONCILE,
  ASSOCIATION_KEY,
  CONTRACT_VIEW,
  COMPANY_VIEW,
  "techfinance.entries.view.own",
  "techfinance.entries.update.own",
  "techfinance.entries.create.own",
  "techfinance.legal_entities.view.workspace",
  "system.workflows.view.workspace",
  "system.workflows.manage.workspace",
];
function workflowActor(fn: (tx: Tx) => Promise<void>) {
  return actor(fn, { extraKeys: WORKFLOW_KEYS });
}
async function workflowFixture(tx: Tx) {
  const id = randomUUID();
  await tx.unsafe("RESET ROLE");
  await tx`insert into workflows(id,workspace_id,owner_id,execution_user_id,enabled,status,published_version)values(${id},${W},${U},${U},true,'published',1)`;
  await tx.unsafe("SET LOCAL ROLE authenticated");
  return id;
}
const workflowPayload = {
  description: "Automatic workflow source without commercial FKs",
  origin_type: "manual",
  direction: "receivable",
  amount: 111,
  currency: "BRL",
  competence_date: "2026-01-01",
  due_date: "2026-01-30",
  status: "open",
  metadata: {},
  legal_entity_id: "70000000-0000-4000-8000-000000000001",
  counterparty_company_id: COMPANY_A,
};
async function workflowWrite(
  tx: Tx,
  workflow: string,
  source = ASSOCIATION_CONTRACT,
  patch: Record<string, unknown> = {},
  version = 1,
) {
  try {
    return await tx.savepoint(async (sp) => {
      await sp.unsafe("RESET ROLE");
      await sp`select set_config('request.jwt.claims','{"role":"service_role"}',true)`;
      await sp.unsafe("SET LOCAL ROLE service_role");
      return (
        await sp`select sales_workflow_record_reconciled(${workflow},'financial_entries','create',NULL,${sp.json(JSON.parse(JSON.stringify({ ...workflowPayload, ...patch })))},${version},'contracts',${source}) result`
      )[0].result;
    });
  } finally {
    await tx.unsafe("RESET ROLE");
    await tx`select set_config('request.jwt.claims',${JSON.stringify({ sub: U, role: "authenticated" })},true)`;
    await tx.unsafe("SET LOCAL ROLE authenticated");
  }
}
it("runs the canonical RLS worker with omitted FKs and retains an immutable automatic-source receipt", async () =>
  workflowActor(async (tx) => {
    const wf = await workflowFixture(tx),
      result = await workflowWrite(tx, wf);
    expect(typeof result.id).toBe("string");
    const [entry] =
      await tx`select origin_type,origin_id,contract_id,service_id from financial_entries where id=${result.id}`;
    expect(entry).toEqual({
      origin_type: "manual",
      origin_id: null,
      contract_id: null,
      service_id: null,
    });
    await tx.unsafe("RESET ROLE");
    expect(
      (
        await tx`select count(*)::int n from finance_reconciliation_private.workflow_entry_receipts where entry_id=${result.id}`
      )[0].n,
    ).toBe(1);
    expect(
      (
        await tx`select count(*)::int n from finance_reconciliation_private.workflow_source_contract_receipts where entry_id=${result.id} and contract_id=${ASSOCIATION_CONTRACT}`
      )[0].n,
    ).toBe(1);
    expect((await tx`select count(*)::int n from techerp_api.subject_sessions`)[0].n).toBe(0);
    await tx.unsafe("SET LOCAL ROLE authenticated");
    await expect(tx.savepoint((sp) => reconcile(sp, result.id))).rejects.toMatchObject({
      code: "23514",
    });
    const manual = await manualEntry(tx);
    await expect(tx.savepoint((sp) => reconcile(sp, manual))).rejects.toMatchObject({
      code: "23514",
    });
    await tx.unsafe("RESET ROLE");
    expect((await tx`select count(*)::int n from financial_entries`)[0].n).toBe(2);
    expect(
      (
        await tx`select count(*)::int n from finance_reconciliation_private.contract_associations`
      )[0].n,
    ).toBe(0);
  }));
it("blocks a real omitted-FK workflow write after explicit Finance reconciliation without creating another entry", async () =>
  workflowActor(async (tx) => {
    const entry = await manualEntry(tx),
      wf = await workflowFixture(tx);
    await reconcile(tx, entry);
    await expect(workflowWrite(tx, wf)).rejects.toMatchObject({ code: "23514" });
    await tx.unsafe("RESET ROLE");
    expect((await tx`select count(*)::int n from financial_entries`)[0].n).toBe(1);
    expect(
      (
        await tx`select count(*)::int n from finance_reconciliation_private.workflow_entry_receipts`
      )[0].n,
    ).toBe(0);
  }));
it("keeps canonical workflow version, executor, source, Finance permission and service-only checks", async () =>
  workflowActor(async (tx) => {
    const wf = await workflowFixture(tx);
    await expect(workflowWrite(tx, wf, ASSOCIATION_CONTRACT, {}, 2)).rejects.toMatchObject({
      code: "42501",
    });
    await expect(workflowWrite(tx, wf, randomUUID())).rejects.toMatchObject({ code: "42501" });
    await expect(
      tx.savepoint(
        (sp) =>
          sp`select sales_workflow_record_reconciled(${wf},'financial_entries','create',NULL,'{}',1,'contracts',${ASSOCIATION_CONTRACT})`,
      ),
    ).rejects.toMatchObject({ code: "42501" });
    await tx.unsafe("RESET ROLE");
    await tx`update workflows set execution_user_id=${O} where id=${wf}`;
    await tx.unsafe("SET LOCAL ROLE authenticated");
    await expect(workflowWrite(tx, wf)).rejects.toMatchObject({ code: "42501" });
    await tx.unsafe("RESET ROLE");
    await tx`update workflows set execution_user_id=${U} where id=${wf}`;
    await tx`update job_role_permission_overrides set effect='deny' where workspace_id=${W} and role_id=${R} and permission_key='techfinance.entries.create.own'`;
    await tx.unsafe("SET LOCAL ROLE authenticated");
    await expect(workflowWrite(tx, wf)).rejects.toMatchObject({ code: "42501" });
    await tx.unsafe("RESET ROLE");
    expect((await tx`select count(*)::int n from financial_entries`)[0].n).toBe(0);
    expect(
      (
        await tx`select count(*)::int n from finance_reconciliation_private.workflow_entry_receipts`
      )[0].n,
    ).toBe(0);
    expect((await tx`select count(*)::int n from techerp_api.subject_sessions`)[0].n).toBe(0);
  }));

it("keeps Finance reconciliation idempotent and preserves all original financial values and payments", async () =>
  financeActor(async (tx) => {
    const entry = await manualEntry(tx, { paid_amount: 100, status: "partial" });
    await tx.unsafe("RESET ROLE");
    await tx`insert into financial_payments(entry_id,workspace_id,created_by,amount)values(${entry},${W},${U},100)`;
    const [before] =
      await tx`select md5(to_jsonb(e)::text) hash from financial_entries e where id=${entry}`;
    const payments = await tx`select * from financial_payments where entry_id=${entry}`;
    await tx.unsafe("SET LOCAL ROLE authenticated");
    const request = randomUUID();
    expect((await reconcile(tx, entry, ASSOCIATION_CONTRACT, null, request)).duplicate).toBe(false);
    expect((await reconcile(tx, entry, ASSOCIATION_CONTRACT, null, request)).duplicate).toBe(true);
    await expect(
      tx.savepoint((sp) => reconcile(sp, entry, OTHER_COMPANY_CONTRACT, null, request)),
    ).rejects.toMatchObject({ code: "23514" });
    await expect(tx.savepoint((sp) => reconcile(sp, entry))).rejects.toMatchObject({
      code: "23514",
    });
    await tx.unsafe("RESET ROLE");
    expect(
      (await tx`select md5(to_jsonb(e)::text) hash from financial_entries e where id=${entry}`)[0],
    ).toEqual(before);
    expect(await tx`select * from financial_payments where entry_id=${entry}`).toEqual(payments);
    expect((await tx`select count(*)::int n from financial_entries`)[0].n).toBe(1);
  }));

function deferredSignal() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
async function syntheticActor(tx: Tx) {
  await tx.unsafe("RESET ROLE");
  await tx`select set_config('request.jwt.claims',${JSON.stringify({ sub: U, role: "authenticated" })},true)`;
  await tx.unsafe("SET LOCAL ROLE authenticated");
}
it("serializes real omitted-FK workflow creation and reconciliation in both concurrent orders", async () => {
  // These commits are confined to this disposable cluster, after every global
  // count assertion. They allow two actual connections to observe each other.
  const contracts = [randomUUID(), randomUUID()] as const,
    workflows = [randomUUID(), randomUUID()] as const;
  const entries: [string, string] = ["", ""];
  await db.begin(async (tx) => {
    for (const key of new Set([...NORMAL, ...SPECIAL, ...WORKFLOW_KEYS]))
      await tx`insert into job_role_permission_overrides(workspace_id,role_id,permission_key,effect)values(${W},${R},${key},'grant')on conflict(workspace_id,role_id,permission_key)do update set effect='grant'`;
    for (const i of [0, 1] as const) {
      await tx`insert into contracts(id,workspace_id,owner_id,role,title,status,legal_entity_id,contracting_legal_entity_id,counterparty_company_id,total_value)values(${contracts[i]},${W},${U},'provider','Synthetic concurrency contract','active','70000000-0000-4000-8000-000000000001','70000000-0000-4000-8000-000000000001',${COMPANY_A},999)`;
      await tx`insert into workflows(id,workspace_id,owner_id,execution_user_id,enabled,status,published_version)values(${workflows[i]},${W},${U},${U},true,'published',1)`;
      entries[i] = await manualEntry(tx);
      await tx.unsafe("RESET ROLE");
    }
  });
  const competitor = newDisposableClient();
  const proofs: Record<string, unknown>[] = [];
  try {
    const [{ pid }] = await competitor`select pg_backend_pid() pid`;
    for (const order of [0, 1] as const) {
      const ready = deferredSignal(),
        release = deferredSignal();
      let holder: Tx | null = null;
      const holderResult = db
        .begin(async (tx) => {
          await syntheticActor(tx);
          if (order === 0) await reconcile(tx, entries[order], contracts[order]);
          else await workflowWrite(tx, workflows[order], contracts[order]);
          holder = tx;
          ready.resolve();
          await release.promise;
        })
        .then(
          () => ({ ok: true as const }),
          (error: unknown) => {
            ready.resolve();
            return { ok: false as const, error };
          },
        );
      await ready.promise;
      if (!holder) {
        const failed = await holderResult;
        if (!failed.ok) throw failed.error;
        throw Error("Lock holder did not start");
      }
      // Assignment occurs inside an awaited callback; preserve its concrete
      // transaction type explicitly for the independent monitoring queries.
      const monitor = holder as Tx;
      let settled = false;
      const contenderResult = competitor
        .begin(async (tx) => {
          await syntheticActor(tx);
          if (order === 0) return workflowWrite(tx, workflows[order], contracts[order]);
          return reconcile(tx, entries[order], contracts[order]);
        })
        .then(
          (value) => {
            settled = true;
            return { ok: true as const, value };
          },
          (error: unknown) => {
            settled = true;
            return { ok: false as const, error };
          },
        );
      let waited = false;
      try {
        await monitor.unsafe("RESET ROLE");
        for (let attempt = 0; attempt < 200; attempt++) {
          await monitor`select pg_stat_clear_snapshot()`;
          const [state] =
            await monitor`select wait_event_type,wait_event,pg_backend_pid() holder_pid,pg_blocking_pids(${pid}) blockers from pg_stat_activity where pid=${pid}`;
          if (state?.wait_event === "advisory" && state.blockers.includes(state.holder_pid)) {
            waited = true;
            proofs.push({
              order: order === 0 ? "reconciliation_first" : "workflow_first",
              waitEvent: state.wait_event,
              blockedByRealHolder: true,
            });
            break;
          }
          if (settled) break;
          await new Promise((done) => setTimeout(done, 10));
        }
      } finally {
        release.resolve();
      }
      const first = await holderResult,
        second = await contenderResult;
      expect(first).toEqual({ ok: true });
      expect(second).toMatchObject({ ok: false, error: { code: "23514" } });
      expect(waited, JSON.stringify({ order, first, second })).toBe(true);
    }
    expect((await db`select count(*)::int n from financial_entries`)[0].n).toBe(3);
    expect(
      (
        await db`select count(*)::int n from finance_reconciliation_private.contract_associations where contract_id=${contracts[0]}`
      )[0].n,
    ).toBe(1);
    expect(
      (
        await db`select count(*)::int n from finance_reconciliation_private.contract_associations where contract_id=${contracts[1]}`
      )[0].n,
    ).toBe(0);
    expect(
      (
        await db`select count(*)::int n from finance_reconciliation_private.workflow_source_contract_receipts where contract_id=${contracts[1]}`
      )[0].n,
    ).toBe(1);
    const qa = "../outputs/service-contract-reconciliation-package13-2026-11-29/qa";
    if (existsSync(qa))
      writeFileSync(
        join(qa, "postgres-p13-concurrent-locks-" + process.pid + ".json"),
        JSON.stringify(
          { proofs, finalEntryCount: 3, noGeneratedThirdObligationDuringReconciliation: true },
          null,
          2,
        ),
      );
  } finally {
    await competitor.end({ timeout: 2 });
  }
});

// KEEP LAST: this probe intentionally commits only synthetic data/policy in the
// disposable cluster. Prior count assertions remain isolated; afterAll removes
// the entire cluster. DDL in a separate transaction models an actual migration.
it("redacts after a restrictive contract policy is committed in a separate transaction", async () => {
  let serviceId = "";
  await db.begin(async (tx) => {
    for (const key of [...NORMAL, ...SPECIAL, ASSOCIATION_KEY, CONTRACT_VIEW])
      await tx`insert into job_role_permission_overrides(workspace_id,role_id,permission_key,effect)values(${W},${R},${key},'grant')on conflict(workspace_id,role_id,permission_key)do update set effect='grant'`;
    await tx`select set_config('request.jwt.claims',${JSON.stringify({ sub: U, role: "authenticated" })},true)`;
    await tx.unsafe("SET LOCAL ROLE authenticated");
    serviceId = (await create(tx, { deal_id: ASSOCIATION_DEAL })).service.id;
    expect((await associate(tx, serviceId)).linked).toBe(true);
  });
  await db.begin(async (tx) => {
    await tx.unsafe(
      `CREATE POLICY p13_committed_hidden ON contracts AS RESTRICTIVE FOR SELECT TO authenticated USING(id<>'${ASSOCIATION_CONTRACT}')`,
    );
  });
  await db.begin(async (tx) => {
    await tx`select set_config('request.jwt.claims',${JSON.stringify({ sub: U, role: "authenticated" })},true)`;
    await tx.unsafe("SET LOCAL ROLE authenticated");
    expect(await tx`select id from contracts where id=${ASSOCIATION_CONTRACT}`).toHaveLength(0);
    const value = await associationContext(tx, serviceId);
    expect(value).toEqual({ linked: true, association: null, canManage: false });
    await expect(
      tx.savepoint((sp) => sp`select contract_later_service_associations(${ASSOCIATION_CONTRACT})`),
    ).rejects.toMatchObject({ code: "42501" });
    const [version] = await tx`select current_setting('server_version') version`;
    const qa = "../outputs/service-contract-reconciliation-package13-2026-11-29/qa";
    if (existsSync(qa))
      writeFileSync(
        join(qa, "postgres-p13-committed-ddl-" + process.pid + ".json"),
        JSON.stringify(
          {
            version: version.version,
            result: value,
            committedSyntheticFixtureOnly: true,
            cleanup: "afterAll removes entire disposable cluster",
          },
          null,
          2,
        ),
      );
  });
});
