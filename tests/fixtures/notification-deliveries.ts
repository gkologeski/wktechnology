import { afterAll, beforeAll } from "vitest";
import postgres from "postgres";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { disposablePostgresStorageArgs } from "./disposable-postgres-storage";
import { setupNotificationBusinessEvents } from "./notification-business-events";
import { setupNotificationProjectEvents } from "./notification-project-events";
import { setupNotificationHirePeople } from "./notification-hire-people";
import { setupNotificationFinance } from "./notification-finance";
import { setupNotificationScheduling } from "./notification-scheduling";

// Actual gateway, private RLS bridge and production permission predicates in a
// disposable PostgreSQL. HTTP cases use cryptographically verified synthetic JWTs
// in real PostgREST, not GoTrue login or any production credential.
const MIGRATION = "drizzle/migrations/0392_notification_center.sql";
const image = "postgres@sha256:266d3c257594e195b309ae9d1805e54c788f1d7b375f56bf6c367aac6c917e7b";
const postgrestImage =
  "postgrest/postgrest@sha256:e9490aa503a5fb07d8e8c80da46e5c0c193894e583b59ed9077e74c4101ffae2";
const docker =
  process.platform === "darwin"
    ? "/Applications/Docker.app/Contents/Resources/bin/docker"
    : "docker";
const container = "techerp-notification-deliveries-ci-" + randomUUID();
const apiContainer = container + "-rest";
const network = container + "-net";
let endpoint = "",
  temporary = "",
  started = false,
  networkStarted = false,
  apiStarted = false,
  httpBase = "",
  jwtSecret = "",
  ownedDatabasePassword = "";
let db: ReturnType<typeof postgres>;
let concurrencyPreparationRequested = false;

/** Opt in during collection; setup keeps its existing fixture deadline. */
export function enableNotificationConcurrencyPreparation() {
  concurrencyPreparationRequested = true;
}
const W = "a1000000-0000-4000-8000-000000000001";
const B = "a1000000-0000-4000-8000-000000000002";
const A = "b1000000-0000-4000-8000-000000000001";
const U = "b1000000-0000-4000-8000-000000000002";
const C = "b1000000-0000-4000-8000-000000000003";
const D = "b1000000-0000-4000-8000-000000000004";
const N = "b1000000-0000-4000-8000-000000000005";
const F = "b1000000-0000-4000-8000-000000000006";
const CEO = "b1000000-0000-4000-8000-000000000007";
const ROLE = "c1000000-0000-4000-8000-000000000001";
const GROUP = "c1000000-0000-4000-8000-000000000002";
const X = "d1000000-0000-4000-8000-000000000001";
const MANAGER_PERSON = "d1000000-0000-4000-8000-000000000002";
const WF = "e1000000-0000-4000-8000-000000000001";
const RUN = "e1000000-0000-4000-8000-000000000002";
const EVENT = "e1000000-0000-4000-8000-000000000003";
const sourceTables = [
  "leads",
  "contacts",
  "companies",
  "deals",
  "tickets",
  "activities",
  "ats_jobs",
  "ats_candidates",
  "ats_applications",
  "ats_interviews",
  "projects",
  "project_tasks",
  "project_milestones",
  "contracts",
  "financial_entries",
  "bank_payments",
  "quotes",
  "proposals",
  "services",
  "recurring_plans",
  "subscription_invoices",
  "customer_invoices",
  "people",
] as const;
const readKeys = [
  "techsales.deals.view.workspace",
  "techsales.leads.view.workspace",
  "techsales.contacts.view.workspace",
  "techsales.companies.view.workspace",
  "techsales.quotes.view.workspace",
  "techsales.proposals.view.workspace",
  "techsales.activities.view.workspace",
  "techsales.tickets.view.workspace",
  "techhire.jobs.view.workspace",
  "techhire.candidates.view.workspace",
  "techpeople.people.view.workspace",
  "techprojects.projects.view.workspace",
  "techprojects.tasks.view.workspace",
  "techprojects.milestones.view.workspace",
  "techcontracts.contracts.view.workspace",
  "techcontracts.approvals.view.workspace",
  "techcontracts.approvals.approve.workspace",
  "techfinance.entries.view.workspace",
  "techservice.services.view.workspace",
  "system.workflow_approvals.view.workspace",
  "system.workflow_approvals.manage.workspace",
];
const dockerRun = (...args: string[]) =>
  execFileSync(docker, ["--host", endpoint, ...args], {
    encoding: "utf8",
    timeout: 90000,
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
function productionFunction(file: string, name: string) {
  const source = readFileSync(file, "utf8").replaceAll(
    "CREATE FUNCTION ",
    "CREATE OR REPLACE FUNCTION ",
  );
  const start = source.lastIndexOf(
    "CREATE OR REPLACE FUNCTION " + (name.includes(".") ? name : "public." + name) + "(",
  );
  if (start < 0) throw Error("Missing production function " + name);
  const tail = source.slice(start),
    opening = /\bAS\s+(\$[a-z_]*\$)/i.exec(tail);
  if (!opening) throw Error("Missing production function body " + name);
  const end = tail.indexOf(opening[1], opening.index + opening[0].length);
  if (end < 0) throw Error("Incomplete production function " + name);
  return tail.slice(0, end + opening[1].length) + ";";
}
async function load(file: string, names: string[]) {
  for (const name of names) {
    try {
      await db.unsafe(productionFunction(file, name));
    } catch (e) {
      throw new Error(
        `Production function ${file}::${name}: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }
}
beforeAll(async () => {
  if (process.platform === "darwin" && !existsSync(docker))
    throw Error("Docker Desktop is required for notification SQL tests.");
  endpoint = execFileSync(
    docker,
    ["context", "inspect", "--format", "{{.Endpoints.docker.Host}}"],
    { encoding: "utf8", timeout: 10000 },
  ).trim();
  if (!endpoint.startsWith("unix://")) throw Error("Only a local Unix Docker socket is allowed.");
  temporary = mkdtempSync(join(tmpdir(), "techerp-notification-deliveries-ci-"));
  const password = randomUUID() + randomUUID(),
    envFile = join(temporary, "postgres.env");
  writeFileSync(
    envFile,
    "POSTGRES_DB=techerp_notification_ci\nPOSTGRES_PASSWORD=" + password + "\n",
    { mode: 0o600 },
  );
  ownedDatabasePassword = password;
  // A dedicated bridge is required: Docker suppresses host port publishing on
  // --internal-only networks. Both published endpoints remain loopback-only.
  dockerRun("network", "create", network);
  networkStarted = true;
  dockerRun(
    "run",
    "-d",
    "--rm",
    "--name",
    container,
    "--network",
    network,
    "--network-alias",
    "notification-db",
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
  if (!/^127\.0\.0\.1:\d+$/.test(mapped)) throw Error("Unexpected disposable PostgreSQL binding");
  db = postgres({
    host: "127.0.0.1",
    port: Number(mapped.split(":")[1]),
    database: "techerp_notification_ci",
    username: "postgres",
    password,
    max: 4,
    connect_timeout: 1,
    onnotice: () => {},
  });
  let ready = false;
  for (let attempt = 0; attempt < 100; attempt++) {
    try {
      await db`select 1`;
      ready = true;
      break;
    } catch {
      await new Promise((done) => setTimeout(done, 100));
    }
  }
  if (!ready) throw Error("Disposable PostgreSQL did not become ready");
  await db.unsafe(readFileSync("tests/fixtures/permission-postgres-ci.sql", "utf8"));
  await db.unsafe(readFileSync("tests/fixtures/notification-recipients.sql", "utf8"));
  for (const table of sourceTables) {
    await db.unsafe(
      `CREATE TABLE IF NOT EXISTS public.${table}(id uuid PRIMARY KEY,workspace_id uuid,owner_id uuid)`,
    );
    for (const [column, type] of [
      ["assigned_to", "uuid"],
      ["created_by", "uuid"],
      ["profile_id", "uuid"],
      ["manager_id", "uuid"],
      ["hiring_manager_id", "uuid"],
      ["recruiter_id", "uuid"],
      ["interviewer_id", "uuid"],
      ["assignee_id", "uuid"],
      ["assignee_ids", "uuid[]"],
      ["project_id", "uuid"],
      ["hiring_area_id", "uuid"],
      ["hiring_revision", "integer DEFAULT 1"],
      ["type", "text"],
      ["area_id", "uuid"],
      ["archived", "boolean DEFAULT false"],
      ["deleted_at", "timestamptz"],
      ["status", "text"],
    ])
      await db.unsafe(`ALTER TABLE public.${table} ADD COLUMN IF NOT EXISTS ${column} ${type}`);
    await db.unsafe(
      `GRANT SELECT ON public.${table} TO authenticated;ALTER TABLE public.${table} ENABLE ROW LEVEL SECURITY`,
    );
  }
  await load("drizzle/migrations/0031_workspace_members_status_inactive.sql", [
    "is_workspace_member",
  ]);
  await load("supabase/migrations/20260719232609_7f93d46f-e789-4bee-8545-3070c21bb549.sql", [
    "is_workspace_admin_v2",
  ]);
  await load("drizzle/migrations/0249_permission_introspection_boundary.sql", [
    "techerp_api.effective_permissions_unchecked",
    "permission_metadata_access",
    "user_effective_permissions",
    "user_data_scope",
  ]);
  await load("supabase/migrations/20260702201807_dbc392d9-6c74-4c4e-a34f-e3949206f95f.sql", [
    "user_has_permission",
  ]);
  await load("drizzle/migrations/0179_techprojects_cycle6_api_offline_ops.sql", [
    "current_user_workspaces",
    "techerp_api.leave",
  ]);
  await db.unsafe(
    "ALTER FUNCTION techerp_api.leave() OWNER TO techerp_api_subject; REVOKE ALL ON FUNCTION techerp_api.leave() FROM PUBLIC,anon,authenticated,service_role;GRANT EXECUTE ON FUNCTION techerp_api.leave() TO techerp_api_subject",
  );
  await load("drizzle/migrations/0120_activities_team_scope_active_membership.sql", [
    "my_team_member_pairs",
  ]);
  await load("drizzle/migrations/0046_view_as_role_only_readonly.sql", ["is_read_only_view"]);
  await load("drizzle/migrations/0216_work_core_prepare.sql", ["work_access_context"]);
  await load("drizzle/migrations/0222_order4_sales_prepare.sql", [
    "sales_access_context",
    "sales_context_access",
    "sales_record_context_access",
    "sales_record_access",
    "sales_area_authorize",
    "sales_event_reference_access",
    "sales_approval_access",
    "techerp_api.sales_worker_check",
  ]);
  await db.unsafe(
    "ALTER FUNCTION techerp_api.sales_worker_check(text,uuid,uuid,uuid,jsonb) OWNER TO techerp_api_subject;REVOKE ALL ON FUNCTION techerp_api.sales_worker_check(text,uuid,uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;GRANT EXECUTE ON FUNCTION techerp_api.sales_worker_check(text,uuid,uuid,uuid,jsonb) TO postgres",
  );
  await load("drizzle/migrations/0258_service_agent_queue.sql", ["sales_worker_authorize"]);
  await load("drizzle/migrations/0222_order4_sales_prepare.sql", [
    "techerp_api.sales_approval_recipient_check",
    "sales_workflow_approval_recipient",
  ]);
  await db.unsafe(
    "ALTER FUNCTION techerp_api.sales_approval_recipient_check(uuid,uuid,text,uuid) OWNER TO techerp_api_subject;REVOKE ALL ON FUNCTION techerp_api.sales_approval_recipient_check(uuid,uuid,text,uuid) FROM PUBLIC,anon,authenticated,service_role;GRANT EXECUTE ON FUNCTION techerp_api.sales_approval_recipient_check(uuid,uuid,text,uuid) TO postgres;REVOKE ALL ON FUNCTION public.sales_workflow_approval_recipient(uuid,uuid,text,uuid,integer) FROM PUBLIC,anon,authenticated;GRANT EXECUTE ON FUNCTION public.sales_workflow_approval_recipient(uuid,uuid,text,uuid,integer) TO service_role",
  );
  await load("drizzle/migrations/0193_hr_action_scope_alignment.sql", ["hr_team_contains"]);
  await load("drizzle/migrations/0201_pipeline_action_scope.sql", ["hr_scope_permission"]);
  await load("drizzle/migrations/0193_hr_action_scope_alignment.sql", ["hr_people_access"]);
  await load("drizzle/migrations/0200_jobs_action_scope.sql", ["ats_job_action_access"]);
  await load("drizzle/migrations/0218_order3_completion_prepare.sql", [
    "work_action_prefix",
    "work_context_access",
    "work_record_context_access",
    "work_record_access",
    "work_row_access",
  ]);
  await load("drizzle/migrations/0210_finance_core_actions.sql", [
    "finance_access_context",
    "finance_context_access",
    "finance_context_entry_access",
    "finance_entry_access",
  ]);
  await load("drizzle/migrations/0122_rbac_wk_phase1_structural.sql", [
    "role_profile_resolve_leader",
  ]);
  // SELECT predicates below call the same production scope functions used by the
  // corresponding policies. The bootstrap omits unrelated business columns/triggers.
  for (const [table, resource, responsible] of [
    ["leads", "techsales.leads", "coalesce(assigned_to,owner_id)"],
    ["contacts", "techsales.contacts", "coalesce(assigned_to,owner_id)"],
    ["companies", "techsales.companies", "coalesce(assigned_to,owner_id)"],
    ["deals", "techsales.deals", "coalesce(assigned_to,owner_id)"],
    ["tickets", "techsales.tickets", "coalesce(assignee_id,owner_id)"],
    ["activities", "techsales.activities", "coalesce(assigned_to,owner_id)"],
    ["quotes", "techsales.quotes", "coalesce(assigned_to,owner_id)"],
    ["proposals", "techsales.proposals", "coalesce(assigned_to,owner_id)"],
    ["workflows", "system.workflows", "owner_id"],
  ]) {
    const sourceResource =
      table === "activities"
        ? "(CASE type::text WHEN 'note' THEN 'techsales.notes' WHEN 'task' THEN 'techsales.tasks' ELSE 'techsales.activities' END)"
        : "'" + resource + "'";
    await db.unsafe(
      `ALTER TABLE public.${table} ENABLE ROW LEVEL SECURITY;GRANT SELECT ON public.${table} TO authenticated;CREATE POLICY source_read ON public.${table} FOR SELECT TO authenticated USING(public.sales_context_access((SELECT public.sales_access_context()),workspace_id,${sourceResource},'view',ARRAY[${responsible}]::uuid[]))`,
    );
  }
  await db.unsafe(`CREATE POLICY source_read ON people FOR SELECT TO authenticated USING(public.hr_people_access(workspace_id,'view',profile_id,manager_id,COALESCE(assigned_to,created_by,owner_id)));
    CREATE POLICY source_read ON ats_jobs FOR SELECT TO authenticated USING(public.ats_job_action_access(workspace_id,'view',owner_id,assigned_to,hiring_manager_id,recruiter_id));
    CREATE POLICY source_read ON ats_candidates FOR SELECT TO authenticated USING(public.hr_scope_permission(workspace_id,'techhire.candidates','view',COALESCE(assigned_to,owner_id)=auth.uid(),public.hr_team_contains(workspace_id,ARRAY[COALESCE(assigned_to,owner_id)])));
    CREATE POLICY source_read ON financial_entries FOR SELECT TO authenticated USING(public.finance_context_access((SELECT public.finance_access_context()),workspace_id,'entries','view',COALESCE(assigned_to,owner_id)));
    CREATE POLICY source_read ON contracts FOR SELECT TO authenticated USING(public.work_record_access('techcontracts.contracts',id,'view'));
    CREATE POLICY source_read ON projects FOR SELECT TO authenticated USING(public.work_record_access('techprojects.projects',id,'view'));
    CREATE POLICY source_read ON project_tasks FOR SELECT TO authenticated USING(public.work_record_access('techprojects.tasks',id,'view'));
    CREATE POLICY source_read ON project_milestones FOR SELECT TO authenticated USING(public.work_row_access('techprojects.milestones',to_jsonb(project_milestones),'view'));
    CREATE POLICY source_read ON services FOR SELECT TO authenticated USING(public.work_row_access('techservice.services',to_jsonb(services),'view'))`);
  await db.unsafe(`ALTER TABLE contract_approvals ENABLE ROW LEVEL SECURITY;
    GRANT SELECT ON contract_approvals TO authenticated;
    CREATE POLICY work_approval_view ON contract_approvals FOR SELECT TO authenticated USING(public.work_context_access((SELECT public.work_access_context()),workspace_id,'techcontracts.approvals','view',ARRAY[coalesce(approver_id,owner_id)]) AND public.work_record_access('techcontracts.contracts',contract_id,'view'))`);
  for (const table of ["deals", "projects", "people", "financial_entries", "ats_jobs", "contracts"])
    await db.unsafe(
      `CREATE POLICY extra_restriction ON ${table} AS RESTRICTIVE FOR SELECT TO authenticated USING(public.notification_fixture_restriction(id))`,
    );
  await db.unsafe(
    "REVOKE ALL ON FUNCTION techerp_api.effective_permissions_unchecked(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;REVOKE ALL ON FUNCTION public.permission_metadata_access(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;GRANT SELECT ON profiles,workspace_members,user_groups,user_group_members TO authenticated",
  );
  const keys = JSON.parse(readFileSync("docs/security/permission-key-catalog.json", "utf8")).keys;
  await db`insert into permissions(key) select jsonb_array_elements_text(${db.json(keys)})`;
  await db.unsafe(readFileSync("drizzle/migrations/0391_notification_recipients.sql", "utf8"));
  await load("drizzle/migrations/0374_hiring_preparation_conditions.sql", [
    "hiring_preparation_access",
  ]);
  await db.unsafe(readFileSync("tests/fixtures/notification-center.sql", "utf8"));
  await db.unsafe(
    "CREATE POLICY source_read ON hiring_preparation_requests FOR SELECT TO authenticated USING(public.hiring_preparation_access(workspace_id,kind,'view'))",
  );
  for (const [table, resource, responsible] of [
    ["whatsapp_conversations", "techsales.inbox.whatsapp", "assigned_to"],
    ["email_threads", "techsales.inbox.email", "assigned_to"],
    ["live_chat_sessions", "techsales.inbox.chat", "assignee_id"],
    ["linkedin_conversations", "techsales.inbox.whatsapp", "assigned_to"],
  ])
    await db.unsafe(
      `CREATE POLICY source_read ON ${table} FOR SELECT TO authenticated USING(public.sales_context_access((SELECT public.sales_access_context()),workspace_id,'${resource}','view',ARRAY[coalesce(${responsible},owner_id)]))`,
    );
  await db.unsafe(readFileSync(MIGRATION, "utf8"));
  await load("drizzle/migrations/0249_permission_introspection_boundary.sql", [
    "work_subject_context",
  ]);
  await load("drizzle/migrations/0129_active_admin_requires_active_membership.sql", [
    "is_active_workspace_admin",
  ]);
  await db.unsafe(
    readFileSync("drizzle/migrations/0131_workflow_delivery_ledger_and_send_policy.sql", "utf8"),
  );
  await db.unsafe(readFileSync("tests/fixtures/notification-deliveries.sql", "utf8"));
  // Use the canonical Cloud table ACLs/RLS verbatim. A narrowed SELECT list
  // still cannot read the private connection table through an authenticated API.
  const cloudSchema = readFileSync(
    "drizzle/migrations/0254_whatsapp_cloud_connections.sql",
    "utf8",
  );
  for (const [startMarker, endMarker] of [
    [
      "ALTER TABLE public.wa_cloud_connections ENABLE ROW LEVEL SECURITY;",
      "-- Ciphertext and app secret",
    ],
    [
      "ALTER TABLE public.wa_cloud_numbers ENABLE ROW LEVEL SECURITY;",
      "CREATE INDEX wa_cloud_numbers_workspace",
    ],
  ]) {
    const start = cloudSchema.indexOf(startMarker);
    const end = cloudSchema.indexOf(endMarker, start);
    if (start < 0 || end <= start) throw Error("Missing canonical Cloud table access boundary");
    await db.unsafe(cloudSchema.slice(start, end));
  }
  await load("drizzle/migrations/0301_whatsapp_number_suppressions.sql", ["wa_phone_key"]);
  try {
    await db.unsafe(readFileSync("drizzle/migrations/0393_notification_deliveries.sql", "utf8"));
  } catch (e) {
    const detail = e as {
      position?: string;
      internal_position?: string;
      internal_query?: string;
      message?: string;
    };
    throw new Error(
      `Migration 0393 position ${detail.position} / internal ${detail.internal_position}: ${detail.message}; ${detail.internal_query ?? ""}`,
    );
  }
  await db.unsafe(readFileSync("drizzle/migrations/0394_notification_center_live.sql", "utf8"));
  // Only Slack physical shape is stubbed. The production RLS predicate and P6
  // authorization bridge / worker functions are loaded unchanged below.
  await db.unsafe(`CREATE TABLE public.slack_integrations(
    id uuid PRIMARY KEY,workspace_id uuid UNIQUE REFERENCES workspaces(id),owner_id uuid NOT NULL,
    access_token text NOT NULL,team_id text,team_name text,default_channel_id text,
    default_channel_name text,scope text);
    ALTER TABLE public.slack_integrations ENABLE ROW LEVEL SECURITY;
    GRANT SELECT(id,workspace_id,owner_id,team_id,team_name,default_channel_id,default_channel_name,scope) ON public.slack_integrations TO authenticated;
    CREATE POLICY source_read ON public.slack_integrations FOR SELECT TO authenticated USING(public.sales_context_access((SELECT public.sales_access_context()),workspace_id,'system.integrations','view',ARRAY[owner_id]));
    CREATE POLICY extra_restriction ON public.slack_integrations AS RESTRICTIVE FOR SELECT TO authenticated USING(public.notification_fixture_restriction(id));`);
  await db.unsafe(readFileSync("drizzle/migrations/0395_notification_slack.sql", "utf8"));
  // Physical provider envelope only: P7 receipt and webhook processing execute
  // the production functions against real PostgreSQL/PostgREST below.
  await db.unsafe(`ALTER TABLE public.wa_cloud_connections
    ADD COLUMN credentials_ciphertext text DEFAULT 'synthetic-fixture-config',
    ADD COLUMN waba_id text DEFAULT '12345678901',
    ADD COLUMN api_version text DEFAULT 'v23.0',
    ADD COLUMN webhook_received_at timestamptz;
    ALTER TABLE public.whatsapp_messages ADD COLUMN delivered_at timestamptz,
    ADD COLUMN read_at timestamptz,ADD COLUMN error_code text,ADD COLUMN error_message text;
    CREATE TABLE public.whatsapp_webhook_events(
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),delivery_id text UNIQUE NOT NULL,
      event text NOT NULL,payload jsonb NOT NULL,workspace_id uuid,
      attempts integer NOT NULL DEFAULT 0,processed_at timestamptz,processing_error text,
      next_attempt_at timestamptz NOT NULL DEFAULT now());
    ALTER TABLE public.whatsapp_number_suppressions
      ADD COLUMN reason text NOT NULL DEFAULT 'no_whatsapp',
      ADD COLUMN error_count integer NOT NULL DEFAULT 1,
      ADD COLUMN last_error_code text,ADD COLUMN last_error_at timestamptz NOT NULL DEFAULT now(),
      ADD COLUMN released_by uuid,ADD COLUMN created_at timestamptz NOT NULL DEFAULT now(),
      ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now(),
      ADD CONSTRAINT notification_fixture_suppression_reason UNIQUE(workspace_id,phone_key,reason);
    GRANT ALL ON public.whatsapp_webhook_events TO service_role;`);
  await load("drizzle/migrations/0301_whatsapp_number_suppressions.sql", [
    "wa_record_suppression",
    "wa_messages_suppression_trg",
  ]);
  await db.unsafe(`REVOKE ALL ON FUNCTION public.wa_record_suppression(uuid,text,text,timestamptz) FROM PUBLIC,anon,authenticated;
    GRANT EXECUTE ON FUNCTION public.wa_record_suppression(uuid,text,text,timestamptz) TO service_role`);
  await db.unsafe(`CREATE TRIGGER trg_wa_messages_suppression AFTER INSERT OR UPDATE OF error_code ON public.whatsapp_messages
    FOR EACH ROW EXECUTE FUNCTION public.wa_messages_suppression_trg()`);
  await db.unsafe(
    readFileSync("drizzle/migrations/0396_notification_whatsapp_guardrails.sql", "utf8"),
  );
  await setupNotificationBusinessEvents(db);
  await setupNotificationProjectEvents(db);
  await setupNotificationHirePeople(db);
  await setupNotificationFinance(db);
  await setupNotificationScheduling(db);
  await db.unsafe(
    readFileSync("drizzle/migrations/0402_notification_whatsapp_senders.sql", "utf8"),
  );
  // The template administration boundary shares this real PostgreSQL/PostgREST
  // cluster instead of starting a separate provider-catalogue fixture.
  await db.unsafe(
    "ALTER TABLE public.wa_cloud_connections ADD COLUMN label text DEFAULT 'Fixture Meta account'",
  );
  const channelSchema = readFileSync(
    "drizzle/migrations/0256_service_channel_registry.sql",
    "utf8",
  );
  const accountStart = channelSchema.indexOf("CREATE TABLE public.service_channel_accounts (");
  const accountEnd = channelSchema.indexOf(
    "CREATE UNIQUE INDEX sdr_playbooks_identity_workspace",
    accountStart,
  );
  const policyStart = channelSchema.indexOf("CREATE POLICY service_channels_read");
  const policyEnd = channelSchema.indexOf("CREATE POLICY service_bindings_read", policyStart);
  if (accountStart < 0 || accountEnd <= accountStart || policyStart < 0 || policyEnd <= policyStart)
    throw Error("Missing canonical service channel account schema or read policy");
  await db.unsafe(channelSchema.slice(accountStart, accountEnd));
  await db.unsafe(
    readFileSync("drizzle/migrations/0330_service_channel_accounts_archived.sql", "utf8"),
  );
  await load("drizzle/migrations/0256_service_channel_registry.sql", ["service_channel_access"]);
  await db.unsafe(
    "ALTER TABLE public.service_channel_accounts ENABLE ROW LEVEL SECURITY; REVOKE ALL ON public.service_channel_accounts FROM PUBLIC,anon,authenticated; GRANT SELECT ON public.service_channel_accounts TO authenticated; GRANT ALL ON public.service_channel_accounts TO service_role",
  );
  await db.unsafe(channelSchema.slice(policyStart, policyEnd));
  await db.unsafe(readFileSync("drizzle/migrations/0403_whatsapp_template_center.sql", "utf8"));
  const barrierMigration = "drizzle/migrations/0576_migration_p2_private_controls.sql";
  const barrierSource = readFileSync(barrierMigration, "utf8");
  const barrierStart = barrierSource.indexOf("CREATE TABLE migration_private.write_barrier (");
  const barrierEnd = barrierSource.indexOf(
    "CREATE TABLE migration_private.control_events",
    barrierStart,
  );
  if (barrierStart < 0 || barrierEnd <= barrierStart)
    throw Error("Missing production barrier schema");
  await db.unsafe(
    "CREATE SCHEMA migration_private; REVOKE ALL ON SCHEMA migration_private FROM PUBLIC; GRANT USAGE ON SCHEMA migration_private TO anon,authenticated",
  );
  await db.unsafe(barrierSource.slice(barrierStart, barrierEnd));
  await db.unsafe("ALTER TABLE migration_private.write_barrier ENABLE ROW LEVEL SECURITY");
  await load(barrierMigration, ["migration_private.gate_open", "migration_p2_gate"]);
  await db.unsafe(
    "REVOKE ALL ON ALL TABLES IN SCHEMA migration_private FROM PUBLIC,anon,authenticated,service_role; REVOKE ALL ON ALL FUNCTIONS IN SCHEMA migration_private FROM PUBLIC,anon,authenticated,service_role; GRANT EXECUTE ON FUNCTION migration_private.gate_open() TO anon,authenticated; REVOKE ALL ON FUNCTION public.migration_p2_gate() FROM PUBLIC,anon,authenticated; GRANT EXECUTE ON FUNCTION public.migration_p2_gate() TO service_role",
  );
  const historic = await db`select count(*)::integer n from notification_workspace_context`;
  if (historic[0].n !== 0) throw Error("Historical rows were attributed to a workspace");
  const authenticatorPassword = randomBytes(32).toString("hex");
  // Hex-only, generated locally; never emitted to a command line or log.
  await db.unsafe(
    "CREATE ROLE authenticator NOINHERIT LOGIN PASSWORD '" + authenticatorPassword + "'",
  );
  await db.unsafe("GRANT anon,authenticated,service_role TO authenticator");
  jwtSecret = randomBytes(48).toString("hex");
  const apiEnvironment = join(temporary, "postgrest.env");
  writeFileSync(
    apiEnvironment,
    [
      "PGRST_DB_URI=postgres://authenticator:" +
        authenticatorPassword +
        "@notification-db:5432/techerp_notification_ci",
      "PGRST_DB_SCHEMAS=public",
      "PGRST_DB_ANON_ROLE=anon",
      "PGRST_JWT_SECRET=" + jwtSecret,
      "PGRST_SERVER_PORT=3000",
      "PGRST_LOG_LEVEL=crit",
      "PGRST_DB_POOL=3",
    ].join("\n") + "\n",
    { mode: 0o600 },
  );
  dockerRun(
    "run",
    "-d",
    "--rm",
    "--name",
    apiContainer,
    "--network",
    network,
    "--env-file",
    apiEnvironment,
    "-p",
    "127.0.0.1::3000",
    postgrestImage,
  );
  apiStarted = true;
  const apiPort = dockerRun("port", apiContainer, "3000/tcp");
  if (!/^127\.0\.0\.1:\d+$/.test(apiPort)) throw Error("Unexpected disposable PostgREST binding");
  httpBase = "http://" + apiPort;
  let apiReady = false;
  for (let attempt = 0; attempt < 100; attempt++) {
    try {
      const response = await fetch(httpBase + "/", { signal: AbortSignal.timeout(1000) });
      if (response.ok) {
        apiReady = true;
        break;
      }
    } catch {
      /* Only the owned loopback API can be retried during startup. */
    }
    await new Promise((done) => setTimeout(done, 100));
  }
  if (!apiReady) throw Error("Disposable PostgREST did not become ready");
  if (concurrencyPreparationRequested) await prepareNotificationConcurrencyBackends();
}, 180000);

/** Opt-in preparation for a suite that races three independent transactions. */
async function prepareNotificationConcurrencyBackends() {
  // postgres.js opens pool connections lazily and discovers array types on
  // each connection. Prepare the three needed backends before timed cases;
  // keep all reservations until all probes settle so one backend cannot serve
  // several probes. Other suites do not pay for unused pool connections.
  const poolPreparationStarted = performance.now();
  const reservations: postgres.ReservedSql[] = [];
  try {
    const probes = await Promise.allSettled(
      Array.from({ length: 3 }, async () => {
        const connection = await db.reserve();
        reservations.push(connection);
        const rows = await connection`select pg_backend_pid() as pid`;
        if (!Number.isInteger(rows[0]?.pid)) throw Error("Invalid fixture backend identity");
        return rows[0].pid as number;
      }),
    );
    const failed = probes.find((probe) => probe.status === "rejected");
    if (failed?.status === "rejected") throw failed.reason;
    const backendIds = new Set(
      probes.flatMap((probe) => (probe.status === "fulfilled" ? [probe.value] : [])),
    );
    if (reservations.length !== 3 || backendIds.size !== 3)
      throw Error("Notification concurrency suite requires three distinct prepared backends");
    console.info(
      "[notification-fixture-pool]",
      JSON.stringify({
        backend_count: backendIds.size,
        preparation_ms: performance.now() - poolPreparationStarted,
      }),
    );
  } finally {
    for (const connection of reservations) connection.release();
  }
}

afterAll(async () => {
  try {
    if (apiStarted) dockerRun("rm", "-f", "-v", apiContainer);
  } finally {
    try {
      if (db) await db.end({ timeout: 2 });
    } finally {
      try {
        if (started) dockerRun("rm", "-f", "-v", container);
      } finally {
        try {
          if (networkStarted) dockerRun("network", "rm", network);
        } finally {
          if (temporary) rmSync(temporary, { recursive: true, force: true });
        }
      }
    }
  }
});

export async function reset() {
  // Pipeline the same ordered statements on one owned transaction/backend.
  // Returning the query array makes postgres.js await every command and roll
  // back the complete reset on failure, without a round trip per seed row.
  await db.begin((tx) => {
    const statements: PromiseLike<unknown>[] = [];
    statements.push(
      tx`update migration_private.write_barrier set state='open',activated_at=null,expires_at=null`,
    );
    // Direct starts bind contracts to preparation requests. Reset that synthetic
    // graph together, including immutable audit children, before reseeding it.
    // Visit the same complete FK closure once, without repeating CASCADE
    // across separate commands. Keep all original targets and identity behavior.
    statements.push(
      tx.unsafe(
        "TRUNCATE financial_payments,financial_entry_allocations,financial_categories,financial_bank_accounts,financial_cost_centers,hiring_fiscal_document_events,hiring_fiscal_document_reviews,hiring_fiscal_documents,hiring_execution_delivery_decisions,hiring_execution_delivery_submissions,hiring_execution_delivery_versions,hiring_execution_deliveries,notification_business_occurrence_receipts,hiring_formalization_events,hiring_formalizations,contract_handoff_settings,contract_signature_participants,hiring_preparation_approval_events,hiring_preparation_approvals,hiring_preparation_reference_values,hiring_execution_starts,hiring_employment_events,hiring_engagements,hiring_access_model_versions,hiring_access_models,hiring_workspace_settings,contracts,hiring_preparation_requests,people_documents,ats_offer_approvals,esign_audit,techerp_offers.sessions," +
          "project_task_statuses,project_lists," +
          "notification_business_event_proofs,notification_business_due_cursors,view_as_test_records,pipelines,contract_attachments,legal_entities,quote_line_items,deal_line_items,service_catalog,contracting_presets,quote_templates,esign_signers,esign_documents,ats_offers,hiring_contract_evidence,contract_forsign_operations,storage.objects," +
          "notification_followup_occurrences,notification_followup_schedules,notification_digest_candidates,notification_digest_batches,notification_digest_settings,workflow_deliveries,notification_delivery_intents,notification_delivery_policies,notification_delivery_consents,notification_whatsapp_health,notification_whatsapp_suppression_receipts,notification_slack_intents,notification_slack_policies,notification_slack_endpoint_state,slack_integrations,workflow_send_policies,service_channel_accounts,wa_cloud_numbers,wa_cloud_connections,whatsapp_number_suppressions,whatsapp_messages,whatsapp_webhook_events,auth.users," +
          "service_agent_sessions,sdr_enrollments,sdr_playbooks,contract_drafts,contract_draft_approvers,notification_workspace_context,notification_user_preferences,notifications,workflow_approvals,contract_approvals,project_members,hiring_demand_steps,hiring_demand_requests,hiring_area_policies,workflow_runs,workflow_events,workflows,workspaces,profiles,workspace_members,user_job_roles,job_roles,job_role_permission_overrides,user_groups,user_group_members,view_as_sessions CASCADE",
      ),
    );
    for (const t of [
      "email_threads",
      "live_chat_sessions",
      "linkedin_conversations",
      "whatsapp_conversations",
    ])
      statements.push(tx.unsafe(`DELETE FROM ${t}`));
    statements.push(tx`insert into workspaces(id,created_by) values(${W},${A}),(${B},${A})`);
    // Keep the identical real authorization graph but seed each relation in one
    // statement. Per-row statements add parse/execute work to every SQL case,
    // even when postgres.js pipelines the transaction's network messages.
    const users = [A, U, C, D, N, F, CEO];
    statements.push(
      tx`insert into profiles(id,active_workspace_id,phone,notification_preferences)
        select value::uuid,case when value::uuid=${F} then ${B}::uuid else ${W}::uuid end,
          '+5548999990001','{"workflow":{"email":true}}'::jsonb
        from jsonb_array_elements_text(${tx.json(users)})`,
    );
    statements.push(
      tx`insert into auth.users(id,email,email_confirmed_at)
        select value::uuid,left(value,8)||'@fixture.invalid',now()
        from jsonb_array_elements_text(${tx.json(users)})`,
    );
    statements.push(
      tx`insert into workspace_members(workspace_id,user_id)
        select case when value::uuid=${F} then ${B}::uuid else ${W}::uuid end,value::uuid
        from jsonb_array_elements_text(${tx.json(users)})`,
    );
    statements.push(tx`insert into job_roles(id,workspace_id) values(${ROLE},${W})`);
    statements.push(
      tx`insert into user_job_roles(role_id,user_id,workspace_id,owner_id)
        select ${ROLE}::uuid,value::uuid,${W}::uuid,${W}::uuid
        from jsonb_array_elements_text(${tx.json([U, C, D, CEO])})`,
    );
    const keys = [
      ...readKeys,
      "system.workflows.view.workspace",
      "system.workflows.manage.workspace",
      "system.notification_settings.view.workspace",
      "system.notification_settings.manage.workspace",
      "system.notification_deliveries.view.workspace",
      "system.channels.view.workspace",
      "system.integrations.view.workspace",
      "system.integrations.manage.workspace",
      "system.whatsapp.manage.workspace",
      "techsales.inbox.email.view.workspace",
      "techsales.inbox.email.create.workspace",
      "techsales.inbox.whatsapp.view.workspace",
      "techsales.inbox.whatsapp.create.workspace",
    ];
    statements.push(
      tx`insert into job_role_permission_overrides(workspace_id,role_id,permission_key,effect)
        select ${W}::uuid,${ROLE}::uuid,value,'grant'
        from jsonb_array_elements_text(${tx.json(keys)})`,
    );
    statements.push(
      tx`insert into user_groups(id,workspace_id,name) values(${GROUP},${W},'Synthetic group')`,
    );
    statements.push(
      tx`insert into user_group_members(group_id,user_id,is_leader)
        select ${GROUP}::uuid,value::uuid,value::uuid=${D}
        from jsonb_array_elements_text(${tx.json([U, C, N, F])})`,
    );
    for (const table of sourceTables) {
      statements.push(tx.unsafe(`DELETE FROM public.${table}`));
      statements.push(
        tx.unsafe(
          `INSERT INTO public.${table}(id,workspace_id,owner_id,assigned_to,created_by,profile_id,assignee_id,project_id) VALUES($1,$2,$3,$4,$5,$4,$4,$1)`,
          [X, W, A, U, C],
        ),
      );
    }
    statements.push(
      tx`insert into people(id,workspace_id,owner_id,profile_id,assigned_to) values(${MANAGER_PERSON},${W},${A},${D},${D})`,
    );
    statements.push(tx`update contracts set status='in_review' where id=${X}`);
    statements.push(
      tx`insert into workflows(id,workspace_id,owner_id,execution_user_id,entity) values(${WF},${W},${A},${A},'deals')`,
    );
    statements.push(
      tx`insert into workflow_events(id,workspace_id,owner_id,entity,entity_id,workflow_version) values(${EVENT},${W},${A},'deals',${X},1)`,
    );
    statements.push(
      tx`insert into workflow_runs(id,workspace_id,owner_id,workflow_id,event_id,entity,entity_id) values(${RUN},${W},${A},${WF},${EVENT},'deals',${X})`,
    );
    statements.push(
      tx`insert into slack_integrations(id,workspace_id,owner_id,access_token,team_name,default_channel_name) values(${X},${W},${A},'https://hooks.slack.com/services/T_FIXTURE/B_FIXTURE/synthetic-not-a-secret','Synthetic team','Synthetic channel')`,
    );
    statements.push(
      tx`insert into wa_cloud_connections(id,workspace_id,enabled,webhook_verified_at) values(${X},${W},true,now())`,
    );
    statements.push(
      tx`insert into wa_cloud_numbers(phone_number_id,connection_id,workspace_id,display_phone_number,quality_rating,status,available) values('123456789',${X},${W},'+554861360001','GREEN','CONNECTED',true)`,
    );
    return statements;
  });
}
export async function withRole<T>(
  role: "service_role" | "authenticated" | "anon",
  actor: string | null,
  fn: (tx: postgres.TransactionSql) => Promise<T>,
  extra: Record<string, unknown> = {},
) {
  return db.begin(async (tx) => {
    // Both session-local settings must finish before the protected query. One
    // parameterized round trip keeps the same transaction/role boundary.
    await tx`select set_config('role',${role},true),set_config('request.jwt.claims',${JSON.stringify({ role, ...(actor ? { sub: actor } : {}), ...extra })},true)`;
    return fn(tx);
  }) as Promise<T>;
}
export function fixtureJwt(
  role: "service_role" | "authenticated" | "anon",
  actor?: string,
  signingSecret = jwtSecret,
) {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const message =
    encode({ alg: "HS256", typ: "JWT" }) +
    "." +
    encode({
      role,
      ...(actor ? { sub: actor } : {}),
      iat: Math.floor(Date.now() / 1000),
      exp: Math.floor(Date.now() / 1000) + 60,
    });
  return message + "." + createHmac("sha256", signingSecret).update(message).digest("base64url");
}

/** Owned loopback PostgREST only; no configured database URL or real JWT. */
export function fixtureHttpBase() {
  if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(httpBase))
    throw new Error("Disposable PostgREST is not ready");
  return httpBase;
}

export async function request(
  path: string,
  body?: Record<string, unknown>,
  actor = U,
  token?: string,
) {
  const response = await fetch(httpBase + path, {
    method: body ? "POST" : "GET",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + (token ?? fixtureJwt("authenticated", actor)),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(4000),
  });
  return { status: response.status, payload: await response.json() };
}
export { db, W, B, A, U, C, D, N, F, ROLE, X, WF, RUN, EVENT };

/** Test-only credentials for an auth service attached to this owned Docker copy. */
export function ownedAuthServiceConfiguration() {
  fixtureHttpBase();
  if (!started || !networkStarted || !ownedDatabasePassword || !jwtSecret)
    throw new Error("Owned disposable backend is not ready");
  return { network, databaseContainer: container, password: ownedDatabasePassword, jwtSecret };
}
