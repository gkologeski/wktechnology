import { disposablePostgresStorageArgs } from "../../../tests/fixtures/disposable-postgres-storage";
import { afterAll, beforeAll, expect, it } from "vitest";
import postgres from "postgres";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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
const container = "techerp-member-person-ci-" + randomUUID();
const W = "aaaaaaaa-0000-4000-8000-00000000000a",
  B = "aaaaaaaa-0000-4000-8000-00000000000b";
const A = "10000000-0000-4000-8000-000000000001",
  T = "10000000-0000-4000-8000-000000000002",
  H = "10000000-0000-4000-8000-000000000003",
  V = "10000000-0000-4000-8000-000000000004";
const R = "30000000-0000-4000-8000-000000000001",
  RG = "30000000-0000-4000-8000-000000000002";
const P = "40000000-0000-4000-8000-000000000001",
  P2 = "40000000-0000-4000-8000-000000000002",
  PH = "40000000-0000-4000-8000-000000000003",
  PB = "40000000-0000-4000-8000-000000000004";
const VIEW = "techpeople.member_links.view.workspace",
  MANAGE = "techpeople.member_links.manage.workspace";
const why = "Identidade explicitamente conferida pelo administrador responsável.";
const native = process.env.TECHERP_NATIVE_PG === "1";
const pgBin =
  process.env.TECHERP_PG_BIN ??
  (process.platform === "darwin"
    ? "/Applications/Postgres.app/Contents/Versions/16/bin/"
    : "/usr/bin/");
let nativeStarted = false;
let endpoint = "",
  temporary = "",
  started = false;
let db: ReturnType<typeof postgres>;
let clientOptions: postgres.Options<Record<string, postgres.PostgresType>>;
let readerCatalogBefore: unknown;
let securityFingerprintBefore: string;
const dockerRun = (...args: string[]) =>
  execFileSync(docker, ["--host", endpoint, ...args], {
    encoding: "utf8",
    timeout: 90000,
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
function sourceFunction(file: string, name: string) {
  const source = readFileSync(file, "utf8"),
    start = source.search(
      new RegExp(
        "CREATE(?: OR REPLACE)? FUNCTION " +
          (name.includes(".") ? name : "public." + name).replaceAll(".", "\\.") +
          "\\(",
      ),
    );
  if (start < 0) throw Error("Missing production function: " + name);
  const tail = source.slice(start),
    opening = /\bAS\s+(\$[a-z_]*\$)/i.exec(tail);
  if (!opening) throw Error("Missing SQL function body: " + name);
  const end = tail.indexOf(opening[1], opening.index + opening[0].length);
  if (end < 0) throw Error("Incomplete SQL function: " + name);
  return tail.slice(0, end + opening[1].length) + ";";
}
function sourceInvitePolicy(file: string, name: string) {
  const source = readFileSync(file, "utf8");
  const statement = source.match(
    new RegExp('CREATE POLICY "?' + name + '"? ON public\\.workspace_invites[\\s\\S]*?;'),
  );
  if (!statement) throw Error("Missing production invitation policy " + name);
  return statement[0];
}
beforeAll(async () => {
  if (native) {
    temporary = mkdtempSync(join(tmpdir(), "techerp-member-person-pg-"));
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
        "-k " + temporary + " -h '' -F -c jit=on",
        "-w",
        "start",
      ],
      { stdio: "pipe", timeout: 30000 },
    );
    nativeStarted = true;
    db = postgres(
      (clientOptions = {
        host: temporary,
        port: 5432,
        database: "postgres",
        username: "postgres",
        max: 1,
        connect_timeout: 1,
        onnotice: () => {},
      }),
    );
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
      ...disposablePostgresStorageArgs,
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
    db = postgres(
      (clientOptions = {
        host: "127.0.0.1",
        port: Number(mapped.split(":")[1]),
        database: "techerp_permission_ci",
        username: "postgres",
        password,
        max: 1,
        connect_timeout: 1,
        onnotice: () => {},
      }),
    );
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
  await db.unsafe(`CREATE SCHEMA extensions; CREATE EXTENSION pgcrypto SCHEMA extensions;
    ALTER TABLE profiles ADD COLUMN full_name text;
    CREATE TABLE auth.users(id uuid PRIMARY KEY,email text,email_confirmed_at timestamptz DEFAULT now(),created_at timestamptz DEFAULT now(),raw_user_meta_data jsonb DEFAULT '{}',raw_app_meta_data jsonb DEFAULT '{}');
    ALTER TABLE workspace_members ADD COLUMN is_test_user boolean NOT NULL DEFAULT false,ADD COLUMN invited_by uuid;
    ALTER TABLE job_roles ADD COLUMN name text,ADD COLUMN is_system boolean DEFAULT false,ADD COLUMN restricted_visibility boolean DEFAULT false;
    ALTER TABLE permission_sets ADD COLUMN is_system boolean DEFAULT false,ADD COLUMN owner_id uuid,ADD COLUMN name text,ADD COLUMN description text,ALTER COLUMN id SET DEFAULT gen_random_uuid();
    ALTER TABLE user_job_roles ADD COLUMN is_primary boolean DEFAULT false,ADD UNIQUE(user_id,role_id,workspace_id);
    ALTER TABLE user_permission_sets ADD COLUMN id uuid DEFAULT gen_random_uuid(),ADD UNIQUE(user_id,set_id,workspace_id);
    ALTER TABLE people ADD COLUMN full_name text,ADD COLUMN status text NOT NULL DEFAULT 'active',ADD COLUMN archived boolean NOT NULL DEFAULT false,
      ADD COLUMN updated_at timestamptz DEFAULT now(),ADD COLUMN hire_date date,ADD COLUMN candidate_id uuid,ADD COLUMN email text,
      ADD COLUMN cpf text,ADD COLUMN salary numeric,ADD COLUMN bank_account text;
    CREATE TABLE workspace_invites(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),workspace_id uuid NOT NULL,email text NOT NULL,role text NOT NULL DEFAULT 'member',
      token text UNIQUE NOT NULL,expires_at timestamptz NOT NULL DEFAULT now()+interval '7 days',accepted_at timestamptz,invited_by uuid NOT NULL,
      permission_set_id uuid,hiring_engagement_id uuid,created_at timestamptz DEFAULT now());
    CREATE TABLE hiring_engagements(id uuid PRIMARY KEY,workspace_id uuid,person_id uuid,status text,model_version_id uuid,job_id uuid,starts_at date DEFAULT current_date,ends_at date,purpose text DEFAULT 'internal',commercial_contract_id uuid);
    CREATE TABLE hiring_access_grants(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),engagement_id uuid,workspace_id uuid,user_id uuid,set_id uuid,revoked_at timestamptz,assignment_id uuid);
    CREATE TABLE hiring_access_model_versions(id uuid PRIMARY KEY,role_id uuid,workspace_id uuid,name text,revision integer DEFAULT 1,permission_keys text[]);
    CREATE TABLE ats_jobs(id uuid PRIMARY KEY,hiring_role_id uuid,workspace_id uuid,hiring_governed boolean DEFAULT false,hiring_purpose text,hiring_approval_status text,deal_id uuid,hiring_contract_id uuid);
    CREATE TABLE hiring_workspace_settings(workspace_id uuid PRIMARY KEY,signature_gate_enabled boolean DEFAULT false);
    CREATE TABLE hiring_employment_events(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),workspace_id uuid,engagement_id uuid,actor_id uuid,kind text,detail jsonb);
    CREATE TABLE ats_candidates(id uuid PRIMARY KEY,workspace_id uuid,assigned_to uuid,owner_id uuid,relationship_owner_id uuid);
    CREATE TABLE people_onboarding_plans(id uuid PRIMARY KEY,workspace_id uuid,person_id uuid,kind text,assigned_to uuid,owner_id uuid);
    CREATE TABLE member_person_fixture_limits(w uuid PRIMARY KEY,max_users integer NOT NULL);
    CREATE FUNCTION public.get_entitlement_limit(w uuid,k text) RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER AS $$ SELECT coalesce((SELECT max_users FROM member_person_fixture_limits f WHERE f.w=$1),100) $$;
    REVOKE SELECT ON public.people FROM authenticated;
    GRANT SELECT(id,workspace_id,full_name,status,archived,profile_id,manager_id,owner_id,assigned_to,created_by,candidate_id,updated_at) ON people TO authenticated;
    GRANT UPDATE(profile_id,full_name,archived,status) ON people TO authenticated;
    GRANT USAGE ON SCHEMA auth,techerp_api TO techerp_api_subject;
    INSERT INTO shared_field_catalog VALUES('techpeople.people','people','full_name',true,ARRAY['full_name']);
  `);
  for (const [file, name] of [
    ["0031_workspace_members_status_inactive.sql", "is_workspace_member"],
    ["0179_techprojects_cycle6_api_offline_ops.sql", "current_user_workspaces"],
    ["0100_admin_of_requires_active_member.sql", "is_workspace_admin_of"],
    ["0120_activities_team_scope_active_membership.sql", "my_team_member_pairs"],
    ["0046_view_as_role_only_readonly.sql", "is_read_only_view"],
    ["0321_hiring_lifecycle.sql", "hiring_set_live"],
    ["0310_hiring_recruitment_authorization.sql", "hiring_recruitment_reason"],
    ["0315_hiring_role_restrictions.sql", "hiring_restricted_roles"],
    ["0315_hiring_role_restrictions.sql", "techerp_api.effective_permissions_unchecked"],
    ["0249_permission_introspection_boundary.sql", "permission_metadata_access"],
    ["0249_permission_introspection_boundary.sql", "user_effective_permissions"],
    ["0216_work_core_prepare.sql", "work_access_context"],
    ["0193_hr_action_scope_alignment.sql", "hr_team_contains"],
    ["0201_pipeline_action_scope.sql", "hr_scope_permission"],
    ["0193_hr_action_scope_alignment.sql", "hr_people_access"],
    ["0195_people_resource_actions.sql", "hr_record_access"],
    ["0273_rls_initplan_people_chat.sql", "hr_people_full_workspaces"],
    ["0315_hiring_role_restrictions.sql", "shared_field_context"],
    ["0228_order5_fields_prepare.sql", "shared_field_mode_for"],
    ["0228_order5_fields_prepare.sql", "shared_field_mask_row"],
    ["0312_hiring_allocation_access_and_invites.sql", "hr_record_links_guard"],
  ]) {
    await db.unsafe(sourceFunction("drizzle/migrations/" + file, name));
    if (name === "user_effective_permissions")
      await db.unsafe(
        sourceFunction(
          "supabase/migrations/20260702201807_dbc392d9-6c74-4c4e-a34f-e3949206f95f.sql",
          "user_has_permission",
        ),
      );
  }
  await db.unsafe(
    sourceFunction(
      "supabase/migrations/20260719232609_7f93d46f-e789-4bee-8545-3070c21bb549.sql",
      "is_workspace_admin_v2",
    ),
  );
  await db.unsafe(
    sourceFunction(
      "supabase/migrations/20260702201807_dbc392d9-6c74-4c4e-a34f-e3949206f95f.sql",
      "user_has_permission",
    ),
  );
  await db.unsafe(`REVOKE ALL ON FUNCTION techerp_api.effective_permissions_unchecked(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
    ALTER TABLE people ENABLE ROW LEVEL SECURITY;
    CREATE POLICY hr_view ON people FOR SELECT TO authenticated USING(workspace_id IN(SELECT hr_people_full_workspaces('view')) OR hr_people_access(workspace_id,'view',profile_id,manager_id,coalesce(assigned_to,created_by,owner_id)));
    CREATE POLICY hr_update ON people FOR UPDATE TO authenticated USING(workspace_id IN(SELECT hr_people_full_workspaces('update')) OR hr_people_access(workspace_id,'update',profile_id,manager_id,coalesce(assigned_to,created_by,owner_id))) WITH CHECK(workspace_id IN(SELECT hr_people_full_workspaces('update')) OR hr_people_access(workspace_id,'update',profile_id,manager_id,coalesce(assigned_to,created_by,owner_id)));
    CREATE POLICY view_as_ro_upd ON people AS RESTRICTIVE FOR UPDATE TO authenticated USING(NOT is_read_only_view()) WITH CHECK(NOT is_read_only_view());
    INSERT INTO permissions(key) SELECT k FROM unnest(ARRAY['system.members.view.workspace','system.members.manage.workspace','system.roles.manage.workspace','techpeople.employment.manage.workspace','techpeople.people.view.workspace','techpeople.people.update.workspace','techpeople.people.create.workspace','techpeople.people.view.own','techpeople.people.update.own']) k;
    ALTER TABLE workspace_invites ENABLE ROW LEVEL SECURITY;
    GRANT SELECT,INSERT,UPDATE,DELETE ON workspace_invites TO anon,authenticated,service_role;
  `);
  for (const [file, name] of [
    ["20260527112354_9a9f6b07-81fc-4d77-b76a-ec93ce946783.sql", "wi_insert_admin"],
    ["20260606162120_a7779f2f-94ab-4dd3-838b-bb0a3e8bc219.sql", "wi_select_own_admin"],
    ["20260606162120_a7779f2f-94ab-4dd3-838b-bb0a3e8bc219.sql", "wi_update_own_admin"],
  ])
    await db.unsafe(sourceInvitePolicy("supabase/migrations/" + file, name));
  await db`insert into workspaces(id,created_by) values(${W},${A}),(${B},${A})`;
  for (const [id, name] of [
    [A, "Administrador"],
    [T, "Colaborador"],
    [H, "Histórico"],
    [V, "Leitor restrito"],
  ]) {
    await db`insert into auth.users(id,email) values(${id},${id + "@fixture.invalid"})`;
    await db`insert into profiles(id,active_workspace_id,full_name) values(${id},${W},${name})`;
    await db`insert into workspace_members(workspace_id,user_id,role,status) values(${W},${id},${id === A ? "admin" : "member"},${id === H ? "inactive" : "active"})`;
  }
  await db`insert into workspace_members(workspace_id,user_id,role) values(${B},${A},'admin'),(${B},${T},'member')`;
  await db`insert into job_roles(id,workspace_id,name) values(${R},${W},'Papel local de auditoria')`;
  await db`insert into job_roles(id,workspace_id,name,is_system) values(${RG},null,'Vendedor',true)`;
  await db`insert into user_job_roles(role_id,user_id,workspace_id) values(${R},${A},${W})`;
  for (const [id, name, workspace, profile] of [
    [P, "Pessoa disponível", W, null],
    [P2, "Segunda pessoa", W, null],
    [PH, "Pessoa histórica", W, H],
    [PB, "Pessoa outro workspace", B, null],
  ]) {
    await db`insert into people(id,workspace_id,full_name,profile_id,cpf,salary,bank_account) values(${id},${workspace},${name},${profile},'CPF-CANARY',987654,'BANK-CANARY')`;
  }
  // No pre-existing identity, role or permission set is manufactured by migration.
  await db.unsafe(
    "CREATE TRIGGER hr_links BEFORE INSERT OR UPDATE ON people FOR EACH ROW EXECUTE FUNCTION hr_record_links_guard()",
  );
  for (const file of [
    "0516_workspace_member_people_links.sql",
    "0517_workspace_invite_person_identity.sql",
    "0518_member_person_view_as_test_boundary.sql",
  ])
    await db.unsafe(readFileSync("drizzle/migrations/" + file, "utf8"));
  readerCatalogBefore = (
    await db`select jsonb_agg(jsonb_build_object('signature',p.oid::regprocedure::text,'owner',p.proowner,'acl',p.proacl,'security_definer',p.prosecdef,'config',p.proconfig) order by p.oid::regprocedure::text) value
      from pg_proc p where p.oid in('member_person_private.visible_people(uuid,text)'::regprocedure,'member_person_private.visible_person(uuid,uuid)'::regprocedure)`
  )[0].value;
  securityFingerprintBefore = (
    await db`select member_person_private.security_fingerprint() value`
  )[0].value;
  await db.unsafe(
    readFileSync("drizzle/migrations/0519_member_person_context_read_performance.sql", "utf8"),
  );
  await db.unsafe(
    readFileSync("drizzle/migrations/0520_member_person_picker_visible_people_limit.sql", "utf8"),
  );
  await db.unsafe(
    readFileSync("drizzle/migrations/0521_member_person_picker_visible_members_limit.sql", "utf8"),
  );
  await db.unsafe(
    readFileSync("drizzle/migrations/0530_member_person_context_batch_visibility.sql", "utf8"),
  );
  // Keep the prior readers only inside this disposable fixture for equivalence.
  await db.unsafe("GRANT CREATE ON SCHEMA member_person_private TO techerp_api_subject");
  for (const [name, args] of [
    ["visible_people", "uuid,text"],
    ["visible_person", "uuid,uuid"],
  ]) {
    await db.unsafe(
      sourceFunction(
        "drizzle/migrations/0516_workspace_member_people_links.sql",
        "member_person_private." + name,
      ).replace(
        "FUNCTION member_person_private." + name + "(",
        "FUNCTION member_person_private.legacy_" + name + "(",
      ),
    );
    await db.unsafe(
      "ALTER FUNCTION member_person_private.legacy_" +
        name +
        "(" +
        args +
        ") OWNER TO techerp_api_subject",
    );
    await db.unsafe(
      "REVOKE ALL ON FUNCTION member_person_private.legacy_" +
        name +
        "(" +
        args +
        ") FROM PUBLIC,anon,authenticated,service_role",
    );
  }
  await db.unsafe("REVOKE CREATE ON SCHEMA member_person_private FROM techerp_api_subject");
}, 120000);

afterAll(async () => {
  if (db) await db.end({ timeout: 1 });
  if (nativeStarted)
    execFileSync(
      pgBin + "pg_ctl",
      ["-D", join(temporary, "data"), "-m", "immediate", "-w", "stop"],
      { stdio: "pipe", timeout: 30000 },
    );
  if (started) dockerRun("rm", "-f", container);
  if (temporary) rmSync(temporary, { recursive: true, force: true });
});

async function rollback(fn: (tx: postgres.TransactionSql) => Promise<void>) {
  const sentinel = Error("member/person fixture rollback");
  try {
    await db.begin(async (tx) => {
      await fn(tx);
      throw sentinel;
    });
  } catch (e) {
    if (e !== sentinel) throw e;
  }
}
async function login(
  tx: postgres.TransactionSql,
  actor = A,
  role = "authenticated",
  session?: string,
) {
  await tx.unsafe("RESET ROLE");
  await tx`select set_config('request.jwt.claims',${JSON.stringify({ sub: actor, role, session_id: session })},true)`;
  await tx.unsafe("SET LOCAL ROLE " + role);
}
async function denied(tx: postgres.TransactionSql, fn: () => Promise<unknown>, code = "42501") {
  await expect(tx.savepoint(async () => fn())).rejects.toMatchObject({ code });
}
async function context(
  tx: postgres.TransactionSql,
  member: string | null = T,
  person: string | null = null,
) {
  return (await tx`select member_person_context(${W},${member},${person},'') r`)[0].r;
}
async function link(
  tx: postgres.TransactionSql,
  options: {
    member?: string;
    person?: string | null;
    kind?: string;
    reason?: string;
    old?: string | null;
    revision?: number;
    workspace?: string;
  } = {},
) {
  return (
    await tx`select member_person_link_set(${options.workspace ?? W},${options.member ?? T},${options.person === undefined ? P : options.person},${options.kind ?? "collaborator"},${options.reason ?? why},${options.old ?? null},${options.revision ?? 0}) r`
  )[0].r;
}
async function policy(tx: postgres.TransactionSql, required = true, revision = 0) {
  return (await tx`select member_person_policy_set(${W},${required},${revision},${why}) r`)[0].r;
}

async function peopleReader(tx: postgres.TransactionSql, legacy = false, search = "") {
  await tx.unsafe("SET LOCAL ROLE techerp_api_subject");
  return legacy
    ? (await tx`select member_person_private.legacy_visible_people(${W},${search}) value`)[0].value
    : (await tx`select member_person_private.visible_people(${W},${search}) value`)[0].value;
}
async function personReader(tx: postgres.TransactionSql, id = P, legacy = false) {
  await tx.unsafe("SET LOCAL ROLE techerp_api_subject");
  return legacy
    ? (await tx`select member_person_private.legacy_visible_person(${W},${id}) value`)[0].value
    : (await tx`select member_person_private.visible_person(${W},${id}) value`)[0].value;
}
async function viewerRole(tx: postgres.TransactionSql, keys: string[]) {
  const role = randomUUID();
  await tx`insert into job_roles(id,workspace_id) values(${role},${W})`;
  await tx`insert into user_job_roles(role_id,user_id,workspace_id) values(${role},${V},${W})`;
  for (const key of keys)
    await tx`insert into job_role_permission_overrides(workspace_id,role_id,permission_key,effect) values(${W},${role},${key},'grant')`;
  return role;
}
async function trackedCalls(tx: postgres.TransactionSql, signature: string) {
  await tx.unsafe("RESET ROLE");
  return Number(
    (
      await tx`select coalesce((select calls from pg_stat_xact_user_functions where funcid=to_regprocedure(${signature})),0) value`
    )[0].value,
  );
}

it("allows an authorized active workspace administrator", async () =>
  rollback(async (tx) => {
    await login(tx);
    const result = await link(tx);
    expect(result.links[0]).toMatchObject({
      memberId: T,
      revision: 1,
      identityKind: "collaborator",
      linkStatus: "linked",
      person: { id: P, label: "Pessoa disponível" },
    });
    expect(JSON.stringify(result)).not.toMatch(/CPF-CANARY|BANK-CANARY|987654/);
    await tx.unsafe("RESET ROLE");
    expect((await tx`select profile_id from people where id=${P}`)[0].profile_id).toBe(T);
    expect(
      (await tx`select count(*)::int n from member_person_private.events where member_id=${T}`)[0]
        .n,
    ).toBe(1);
    expect((await tx`select count(*)::int n from user_job_roles where user_id=${T}`)[0].n).toBe(0);
    expect(
      (await tx`select count(*)::int n from user_permission_sets where user_id=${T}`)[0].n,
    ).toBe(0);
  }));
it("rejects a missing member-link permission", async () =>
  rollback(async (tx) => {
    await tx`delete from permissions where key=${VIEW}`;
    await login(tx);
    await denied(tx, () => context(tx));
    await denied(tx, () => link(tx));
    await tx.unsafe("RESET ROLE");
    expect((await tx`select profile_id from people where id=${P}`)[0].profile_id).toBeNull();
  }));
it("rejects an explicit permission deny", async () =>
  rollback(async (tx) => {
    await tx`insert into job_role_permission_overrides(workspace_id,role_id,permission_key,effect) values(${W},${R},${MANAGE},'deny')`;
    await login(tx);
    expect((await context(tx)).canManage).toBe(false);
    await denied(tx, () => link(tx));
  }));
it("rejects another workspace", async () =>
  rollback(async (tx) => {
    await tx`update profiles set active_workspace_id=${B} where id=${A}`;
    await login(tx);
    await denied(tx, () => context(tx));
    await denied(tx, () => link(tx));
    await tx.unsafe("RESET ROLE");
    expect((await tx`select profile_id from people where id=${P}`)[0].profile_id).toBeNull();
  }));
it("rejects an inactive actor", async () =>
  rollback(async (tx) => {
    await tx`update workspace_members set status='inactive' where workspace_id=${W} and user_id=${A}`;
    await login(tx);
    await denied(tx, () => context(tx));
    await denied(tx, () => link(tx));
    await tx.unsafe("RESET ROLE");
    expect((await tx`select profile_id from people where id=${P}`)[0].profile_id).toBeNull();
  }));

it("retains historical inactive links and existing active pending members", async () =>
  rollback(async (tx) => {
    await login(tx);
    expect((await context(tx, H)).links[0]).toMatchObject({
      memberStatus: "inactive",
      linkStatus: "linked",
      revision: 0,
      person: { id: PH },
    });
    expect((await policy(tx)).policyRequired).toBe(true);
    expect((await context(tx)).links[0]).toMatchObject({
      memberStatus: "active",
      linkStatus: "pending",
    });
    await tx.unsafe("RESET ROLE");
    await tx`update workspace_members set status='active' where workspace_id=${W} and user_id=${T}`;
    await tx.unsafe("SET CONSTRAINTS ALL IMMEDIATE");
  }));
it("requires a usable person or explicit exception for new activation only in enabled workspaces", async () =>
  rollback(async (tx) => {
    await login(tx);
    await policy(tx);
    await tx.unsafe("RESET ROLE");
    const fresh = randomUUID();
    await tx`insert into profiles(id,full_name,active_workspace_id) values(${fresh},'Novo',${W})`;
    await denied(
      tx,
      async () => {
        await tx`insert into workspace_members(workspace_id,user_id) values(${W},${fresh})`;
        await tx.unsafe("SET CONSTRAINTS ALL IMMEDIATE");
      },
      "23514",
    );
    await tx`insert into workspace_members(workspace_id,user_id,status) values(${W},${fresh},'inactive')`;
    await login(tx);
    await link(tx, { member: fresh });
    await tx.unsafe("RESET ROLE");
    await tx`update workspace_members set status='active' where workspace_id=${W} and user_id=${fresh}`;
    await tx.unsafe("SET CONSTRAINTS ALL IMMEDIATE");
    const other = randomUUID();
    await tx`insert into profiles(id) values(${other})`;
    await tx`insert into workspace_members(workspace_id,user_id) values(${B},${other})`;
    await tx.unsafe("SET CONSTRAINTS ALL IMMEDIATE");
  }));
it("requires CAS and enforces one person per member per workspace while allowing atomic relink", async () =>
  rollback(async (tx) => {
    await login(tx);
    await link(tx);
    await denied(tx, () => link(tx), "40001");
    await denied(tx, () => link(tx, { person: null, old: P, revision: 1 }), "23514");
    await denied(tx, () => link(tx, { member: A, person: P }), "23514");
    const updated = await link(tx, { person: P2, old: P, revision: 1 });
    expect(updated.links[0]).toMatchObject({ revision: 2, person: { id: P2 } });
    await tx.unsafe("RESET ROLE");
    expect((await tx`select profile_id from people where id=${P}`)[0].profile_id).toBeNull();
    await tx`update profiles set active_workspace_id=${B} where id=${A}`;
    await login(tx);
    await link(tx, { workspace: B, person: PB });
    await tx.unsafe("RESET ROLE");
    expect((await tx`select count(*)::int n from people where profile_id=${T}`)[0].n).toBe(2);
  }));
it("audits justified external and technical exceptions without changing inactive membership", async () =>
  rollback(async (tx) => {
    await login(tx);
    await denied(tx, () => link(tx, { person: null, kind: "technical", reason: "short" }), "22023");
    const result = await link(tx, { person: null, kind: "external" });
    expect(result.links[0]).toMatchObject({
      identityKind: "external",
      exceptionReason: why,
      revision: 1,
    });
    await denied(tx, () => link(tx, { person: null, kind: "collaborator", revision: 1 }), "23514");
    await denied(tx, () => link(tx, { person: P, kind: "technical", revision: 1 }), "22023");
    await link(tx, { member: H, person: null, old: PH, kind: "technical" });
    expect((await context(tx, H)).links[0]).toMatchObject({
      identityKind: "technical",
      memberStatus: "inactive",
      person: null,
    });
    await tx.unsafe("RESET ROLE");
    await denied(
      tx,
      () => tx`update member_person_private.events set reason='Changed reason'`,
      "42501",
    );
  }));
it("blocks generic profile writes and spoofed hiring GUCs", async () =>
  rollback(async (tx) => {
    await login(tx);
    await denied(tx, () => tx`update people set profile_id=${T} where id=${P}`);
    await tx`select set_config('app.hiring_accept',${randomUUID()},true)`;
    await denied(tx, () => tx`update people set profile_id=${A} where id=${P}`);
    await denied(tx, () => tx.unsafe("SELECT * FROM member_person_private.events"));
    await denied(tx, () =>
      tx.unsafe("SELECT member_person_private.set_identity(null,null,null,null,null,null,null)"),
    );
  }));
it("preserves governed hiring links and the canonical authenticated acceptance path", async () =>
  rollback(async (tx) => {
    const engagement = randomUUID(),
      model = randomUUID(),
      job = randomUUID();
    await tx`insert into hiring_access_model_versions(id,workspace_id,role_id,name,permission_keys) values(${model},${W},${R},'Modelo canônico',ARRAY['techpeople.people.view.own'])`;
    await tx`insert into ats_jobs(id,workspace_id,hiring_role_id) values(${job},${W},${R})`;
    await tx`update people set email=${T + "@fixture.invalid"} where id=${P}`;
    await tx`insert into hiring_engagements(id,workspace_id,person_id,status,job_id,model_version_id) values(${engagement},${W},${P},'active',${job},${model})`;
    await tx`insert into workspace_invites(workspace_id,email,token,invited_by,hiring_engagement_id) values(${W},${T + "@fixture.invalid"},'canonical-hiring-fixture-token',${A},${engagement})`;
    await login(tx);
    await policy(tx);
    await denied(tx, () => link(tx), "23514");
    await tx`select set_config('app.hiring_accept',${engagement},true)`;
    await denied(tx, () => tx`update people set profile_id=${A} where id=${P}`);
    await login(tx, T);
    await tx`select hiring_accept_invite('canonical-hiring-fixture-token')`;
    await login(tx, A);
    expect((await context(tx, T)).links[0]).toMatchObject({
      identityKind: "collaborator",
      person: { id: P },
      revision: 1,
    });
    await tx.unsafe("RESET ROLE");
    expect(
      (await tx`select origin from member_person_private.events where member_id=${T}`)[0].origin,
    ).toBe("hiring");
    await tx.unsafe("SET CONSTRAINTS ALL IMMEDIATE");
  }));
it("respects HR row visibility, masked names and read-only simulation", async () =>
  rollback(async (tx) => {
    const role = randomUUID();
    await tx`insert into job_roles(id,workspace_id) values(${role},${W})`;
    await tx`insert into user_job_roles(role_id,user_id,workspace_id) values(${role},${V},${W})`;
    for (const key of [VIEW, "system.members.view.workspace", "techpeople.people.view.workspace"])
      await tx`insert into job_role_permission_overrides(workspace_id,role_id,permission_key,effect) values(${W},${role},${key},'grant')`;
    await login(tx);
    await link(tx);
    await login(tx, V);
    expect((await context(tx)).links[0].person.id).toBe(P);
    await tx.unsafe("RESET ROLE");
    await tx`insert into field_permission_rules(resource,field,mode,workspace_id,role_id) values('techpeople.people','full_name','hidden',${W},${role})`;
    await login(tx, V);
    const hidden = await context(tx);
    expect(hidden.links[0]).toMatchObject({ person: null, linkStatus: "unavailable" });
    expect(JSON.stringify(hidden)).not.toContain("Pessoa disponível");
    await tx.unsafe("RESET ROLE");
    await tx`delete from job_role_permission_overrides where role_id=${role} and permission_key='techpeople.people.view.workspace'`;
    await login(tx, V);
    expect((await context(tx)).links[0].person).toBeNull();
    await tx.unsafe("RESET ROLE");
    const session = randomUUID();
    await tx`insert into view_as_sessions(session_id,mode) values(${session},'role')`;
    await login(tx, A, "authenticated", session);
    expect((await context(tx)).canManage).toBe(false);
    await denied(tx, () => link(tx));
  }));
it("keeps the policy service transport and technical account preparation private", async () =>
  rollback(async (tx) => {
    await login(tx);
    await denied(tx, () => tx`select member_person_policy_required(${W})`);
    await denied(tx, () => tx`select member_person_prepare_test_member(${W},${A},${T},${R})`);
    await login(tx, A, "anon");
    await denied(tx, () => context(tx));
    await tx.unsafe("RESET ROLE");
    expect(
      (
        await tx`select has_function_privilege('service_role','public.member_person_policy_required(uuid)','EXECUTE') r`
      )[0].r,
    ).toBe(true);
    expect(
      (
        await tx`select has_function_privilege('authenticated','public.workspace_invite_identity_complete(text,uuid,uuid)','EXECUTE') r`
      )[0].r,
    ).toBe(false);
  }));
it("prepares only new isolated technical test accounts under the enabled policy", async () =>
  rollback(async (tx) => {
    await login(tx);
    await policy(tx);
    await tx.unsafe("RESET ROLE");
    const user = randomUUID();
    await tx`insert into auth.users(id,email,raw_user_meta_data) values(${user},'ver-como+0123456789abcdef01234567@teste.wktechnology.invalid','{"is_test_user":true}'::jsonb)`;
    await tx`insert into profiles(id,active_workspace_id,full_name) values(${user},${W},'Teste isolado')`;
    await login(tx, A, "service_role");
    await tx`select member_person_prepare_test_member(${W},${A},${user},${R})`;
    await tx.unsafe("SET CONSTRAINTS ALL IMMEDIATE");
    await denied(tx, () => tx`select member_person_prepare_test_member(${W},${A},${user},${R})`);
    await tx.unsafe("RESET ROLE");
    expect(
      (
        await tx`select identity_kind from member_person_private.heads where workspace_id=${W} and member_id=${user}`
      )[0].identity_kind,
    ).toBe("technical");
    expect((await tx`select count(*)::int n from user_job_roles where user_id=${user}`)[0].n).toBe(
      0,
    );
    await tx`delete from workspace_members where workspace_id=${W} and user_id=${user}`;
    await tx`delete from profiles where id=${user}`;
    await tx`delete from auth.users where id=${user}`;
  }));
it("rejects non-test, reused, stale or foreign test-account requests", async () =>
  rollback(async (tx) => {
    const user = randomUUID();
    await tx`insert into auth.users(id,email,raw_user_meta_data) values(${user},'human@fixture.invalid','{}'::jsonb)`;
    await tx`insert into profiles(id,active_workspace_id) values(${user},${W})`;
    await login(tx, A, "service_role");
    await denied(tx, () => tx`select member_person_prepare_test_member(${W},${V},${user},${R})`);
    await denied(tx, () => tx`select member_person_prepare_test_member(${W},${A},${user},${RG})`);
    await denied(tx, () => tx`select member_person_prepare_test_member(${W},${A},${user},${R})`);
    await denied(tx, () => tx`select member_person_prepare_test_member(${W},${A},${T},${R})`);
    await tx.unsafe("RESET ROLE");
    await tx`update auth.users set email='ver-como+0123456789abcdef01234567@teste.wktechnology.invalid',raw_user_meta_data='{"is_test_user":true}'::jsonb,created_at=now()-interval '1 hour' where id=${user}`;
    await login(tx, A, "service_role");
    await denied(tx, () => tx`select member_person_prepare_test_member(${W},${A},${user},${R})`);
    await tx.unsafe("RESET ROLE");
    await tx`update auth.users set created_at=now()+interval '1 hour' where id=${user}`;
    await login(tx, A, "service_role");
    await denied(tx, () => tx`select member_person_prepare_test_member(${W},${A},${user},${R})`);
    await tx.unsafe("RESET ROLE");
    await tx`update workspace_members set status='inactive' where user_id=${A} and workspace_id=${W}`;
    await login(tx, A, "service_role");
    await denied(tx, () => tx`select member_person_prepare_test_member(${W},${A},${user},${R})`);
  }));
it("fails closed if the reviewed HR policies or resolver definitions change", async () =>
  rollback(async (tx) => {
    await tx.unsafe("ALTER POLICY hr_view ON people USING (true)");
    const invite = randomUUID();
    await tx`insert into workspace_invites(id,workspace_id,email,token,invited_by,person_id,member_identity_reason) values(${invite},${W},'test@fixture.invalid','sufficiently-long-fixture-token',${A},${P},${why})`;
    await denied(
      tx,
      () =>
        tx`select member_person_private.assert_invite_identity(i) from workspace_invites i where id=${invite}`,
    );
  }));
it("validates invitation identity with actual HR permissions and recipient-specific history", async () =>
  rollback(async (tx) => {
    await login(tx);
    await policy(tx);
    await denied(
      tx,
      () =>
        tx`select member_person_invite_validate(${W},null,'collaborator',${why},'new@fixture.invalid')`,
      "22023",
    );
    expect(
      (
        await tx`select member_person_invite_validate(${W},${P},'collaborator',${why},'new@fixture.invalid') r`
      )[0].r,
    ).toBe(true);
    expect(
      (
        await tx`select member_person_invite_validate(${W},${PH},'collaborator',${why},${H + "@fixture.invalid"}) r`
      )[0].r,
    ).toBe(true);
    await denied(
      tx,
      () =>
        tx`select member_person_invite_validate(${W},${PH},'collaborator',${why},'other@fixture.invalid')`,
    );
    await tx.unsafe("RESET ROLE");
    await tx`insert into job_role_permission_overrides(workspace_id,role_id,permission_key,effect) values(${W},${R},'techpeople.people.update.workspace','deny')`;
    await login(tx);
    await denied(
      tx,
      () =>
        tx`select member_person_invite_validate(${W},${P},'collaborator',${why},'new@fixture.invalid')`,
    );
  }));
it("serializes competing bindings of the same person without duplicate identity", async () => {
  const person = randomUUID(),
    one = randomUUID(),
    two = randomUUID();
  for (const user of [one, two]) {
    await db`insert into profiles(id,active_workspace_id,full_name) values(${user},${W},'Concorrência isolada')`;
    await db`insert into workspace_members(workspace_id,user_id) values(${W},${user})`;
  }
  await db`insert into people(id,workspace_id,full_name) values(${person},${W},'Pessoa concorrente')`;
  const clients = [postgres({ ...clientOptions, max: 1 }), postgres({ ...clientOptions, max: 1 })];
  try {
    const result = await Promise.allSettled(
      clients.map((client, index) =>
        client.begin(async (tx) => {
          await login(tx);
          await link(tx, { member: index === 0 ? one : two, person });
        }),
      ),
    );
    expect(result.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const rejected = result.find((r) => r.status === "rejected") as PromiseRejectedResult;
    expect(rejected.reason).toMatchObject({ code: "23514" });
    expect(
      (
        await db`select count(*)::int n from people where workspace_id=${W} and profile_id in(${one},${two})`
      )[0].n,
    ).toBe(1);
  } finally {
    await Promise.all(clients.map((client) => client.end({ timeout: 1 })));
  }
});
it("completes invitations atomically with exact identity and current authority", async () =>
  rollback(async (tx) => {
    await tx.unsafe(readFileSync("tests/fixtures/member-person-invites.fixture.sql", "utf8"));
  }));

it("does not treat a moved membership as an existing active legacy identity", async () =>
  rollback(async (tx) => {
    await login(tx);
    await policy(tx);
    await tx.unsafe("RESET ROLE");
    const replacement = randomUUID();
    await tx`insert into profiles(id,active_workspace_id) values(${replacement},${W})`;
    await denied(
      tx,
      async () => {
        await tx`update workspace_members set user_id=${replacement} where workspace_id=${W} and user_id=${T}`;
        await tx.unsafe("SET CONSTRAINTS ALL IMMEDIATE");
      },
      "23514",
    );
    expect(
      (await tx`select status from workspace_members where workspace_id=${W} and user_id=${T}`)[0]
        .status,
    ).toBe("active");
  }));
it("rechecks service invitation HR authority, person availability and tenant before activation", async () =>
  rollback(async (tx) => {
    const set = randomUUID(),
      invite = randomUUID();
    await tx`insert into permission_sets(id,workspace_id) values(${set},${W})`;
    await tx`insert into workspace_invites(id,workspace_id,email,token,invited_by,permission_set_id,person_id,member_identity_reason)
    values(${invite},${W},'new-person@fixture.invalid','service-hr-recheck-fixture-token',${A},${set},${P},${why})`;
    await login(tx, A, "service_role");
    expect(
      (
        await tx`select workspace_invite_identity_preflight('service-hr-recheck-fixture-token') r`
      )[0].r,
    ).toBe(true);
    for (const key of ["techpeople.people.view.workspace", "techpeople.people.update.workspace"]) {
      await tx.unsafe("RESET ROLE");
      await tx`insert into job_role_permission_overrides(workspace_id,role_id,permission_key,effect) values(${W},${R},${key},'deny')`;
      await login(tx, A, "service_role");
      await denied(
        tx,
        () => tx`select workspace_invite_identity_preflight('service-hr-recheck-fixture-token')`,
      );
      await tx.unsafe("RESET ROLE");
      await tx`delete from job_role_permission_overrides where role_id=${R} and permission_key=${key}`;
    }
    await tx`update people set archived=true where id=${P}`;
    await login(tx, A, "service_role");
    await denied(
      tx,
      () => tx`select workspace_invite_identity_preflight('service-hr-recheck-fixture-token')`,
    );
    await tx.unsafe("RESET ROLE");
    await tx`update people set archived=false where id=${P}`;
    await tx`update workspace_invites set person_id=${PB} where id=${invite}`;
    await login(tx, A, "service_role");
    await denied(
      tx,
      () => tx`select workspace_invite_identity_preflight('service-hr-recheck-fixture-token')`,
    );
    await tx.unsafe("RESET ROLE");
    expect(
      (await tx`select accepted_at from workspace_invites where id=${invite}`)[0].accepted_at,
    ).toBeNull();
    expect((await tx`select profile_id from people where id=${P}`)[0].profile_id).toBeNull();
  }));

it("never lets a stale invitation replace a person or erase one through an exception", async () =>
  rollback(async (tx) => {
    const set = randomUUID();
    await tx`insert into permission_sets(id,workspace_id) values(${set},${W})`;
    for (const [token, person, kind] of [
      ["stale-person-selection-fixture-token", P2, "collaborator"],
      ["stale-exception-selection-fixture-token", null, "technical"],
    ])
      await tx`insert into workspace_invites(workspace_id,email,token,invited_by,permission_set_id,person_id,member_identity_kind,member_identity_reason)
        values(${W},${T + "@fixture.invalid"},${token},${A},${set},${person},${kind},${why})`;
    await login(tx);
    await policy(tx);
    await link(tx);
    await denied(
      tx,
      () =>
        tx`select member_person_invite_validate(${W},${P2},'collaborator',${why},${T + "@fixture.invalid"})`,
    );
    await tx.unsafe("RESET ROLE");
    await tx`update workspace_members set status='inactive' where workspace_id=${W} and user_id=${T}`;
    await login(tx, A, "service_role");
    for (const token of [
      "stale-person-selection-fixture-token",
      "stale-exception-selection-fixture-token",
    ]) {
      await denied(tx, () => tx`select workspace_invite_identity_preflight(${token})`);
      await denied(tx, () => tx`select workspace_invite_identity_complete(${token},${T},${RG})`);
    }
    await tx.unsafe("RESET ROLE");
    await denied(
      tx,
      () =>
        tx`select member_person_private.bind_invited_member(${W},${T},${P2},'collaborator',${why},${A})`,
      "23514",
    );
    await denied(
      tx,
      () =>
        tx`select member_person_private.bind_invited_member(${W},${T},null,'technical',${why},${A})`,
      "23514",
    );
    expect((await tx`select profile_id from people where id=${P}`)[0].profile_id).toBe(T);
    expect(
      (await tx`select status from workspace_members where workspace_id=${W} and user_id=${T}`)[0]
        .status,
    ).toBe("inactive");
    expect(
      (
        await tx`select count(*)::int n from member_person_private.events where workspace_id=${W} and member_id=${T}`
      )[0].n,
    ).toBe(1);
    expect(
      (
        await tx`select count(*)::int n from workspace_invites where permission_set_id=${set} and accepted_at is not null`
      )[0].n,
    ).toBe(0);
  }));

it("restores a removed membership only to its explicitly selected historical person and proven account", async () =>
  rollback(async (tx) => {
    const set = randomUUID();
    await tx`insert into permission_sets(id,workspace_id) values(${set},${W})`;
    await tx`delete from workspace_members where workspace_id=${W} and user_id=${H}`;
    await tx`insert into workspace_invites(workspace_id,email,token,invited_by,permission_set_id,person_id,member_identity_reason)
      values(${W},${H + "@fixture.invalid"},'historical-membership-restoration-fixture-token',${A},${set},${PH},${why})`;
    await login(tx);
    await policy(tx);
    expect(
      (
        await tx`select member_person_invite_validate(${W},${PH},'collaborator',${why},${H + "@fixture.invalid"}) r`
      )[0].r,
    ).toBe(true);
    await login(tx, A, "service_role");
    await denied(
      tx,
      () =>
        tx`select workspace_invite_identity_complete('historical-membership-restoration-fixture-token',${T},${RG})`,
    );
    expect(
      (
        await tx`select workspace_invite_identity_preflight('historical-membership-restoration-fixture-token') r`
      )[0].r,
    ).toBe(true);
    await tx`select workspace_invite_identity_complete('historical-membership-restoration-fixture-token',${H},${RG})`;
    await tx.unsafe("SET CONSTRAINTS ALL IMMEDIATE");
    await tx.unsafe("RESET ROLE");
    expect((await tx`select profile_id from people where id=${PH}`)[0].profile_id).toBe(H);
    expect(
      (await tx`select status from workspace_members where workspace_id=${W} and user_id=${H}`)[0]
        .status,
    ).toBe("active");
    expect(
      (
        await tx`select count(*)::int n from member_person_private.events where workspace_id=${W} and member_id=${H}`
      )[0].n,
    ).toBe(1);
  }));

it("raw invitation reads expose only the pre-existing columns", async () =>
  rollback(async (tx) => {
    const invite = randomUUID();
    await tx`insert into workspace_invites(id,workspace_id,email,token,invited_by,person_id,member_identity_reason)
      values(${invite},${W},'raw-reader@fixture.invalid','raw-reader-minimal-invitation-token',${A},${P},${why})`;
    await login(tx);
    expect((await tx`select id,email from workspace_invites where id=${invite}`)[0]).toMatchObject({
      id: invite,
      email: "raw-reader@fixture.invalid",
    });
    for (const column of [
      "person_id",
      "member_identity_kind",
      "member_identity_reason",
      "accepted_by",
    ]) {
      await denied(tx, () => tx.unsafe("SELECT " + column + " FROM workspace_invites"));
      expect(
        (
          await tx`select has_column_privilege('authenticated','public.workspace_invites',${column},'SELECT') r`
        )[0].r,
      ).toBe(false);
      expect(
        (
          await tx`select has_column_privilege('anon','public.workspace_invites',${column},'SELECT') r`
        )[0].r,
      ).toBe(false);
      expect(
        (
          await tx`select has_column_privilege('service_role','public.workspace_invites',${column},'SELECT') r`
        )[0].r,
      ).toBe(true);
    }
    await denied(tx, () => tx.unsafe("SELECT * FROM workspace_invites"));
  }));

it("direct invitation writes cannot borrow another administrator or forge acceptance", async () =>
  rollback(async (tx) => {
    const other = randomUUID(),
      invite = randomUUID();
    await tx`insert into profiles(id,active_workspace_id,full_name) values(${other},${W},'Outro administrador de teste')`;
    await tx`insert into workspace_members(workspace_id,user_id,role) values(${W},${other},'admin')`;
    await tx`insert into workspace_invites(id,workspace_id,email,token,invited_by,person_id,member_identity_reason)
      values(${invite},${W},'direct-writer@fixture.invalid','direct-writer-provenance-fixture-token',${A},${P},${why})`;
    await login(tx);
    await denied(tx, () => tx`update workspace_invites set invited_by=${other} where id=${invite}`);
    await denied(tx, () => tx`update workspace_invites set accepted_at=now() where id=${invite}`);
    await denied(tx, () => tx`update workspace_invites set accepted_by=${T} where id=${invite}`);
    await denied(
      tx,
      () =>
        tx`update workspace_invites set email='another-recipient@fixture.invalid' where id=${invite}`,
    );
    await tx`select set_config('app.hiring_invite','on',true)`;
    await denied(
      tx,
      () =>
        tx`update workspace_invites set hiring_engagement_id=${randomUUID()} where id=${invite}`,
    );
    await tx.unsafe("RESET ROLE");
    expect(
      (
        await tx`select invited_by,accepted_at,accepted_by from workspace_invites where id=${invite}`
      )[0],
    ).toMatchObject({ invited_by: A, accepted_at: null, accepted_by: null });
  }));

it("direct invitation identity edits use the real actor permissions even with spoofed service claims", async () =>
  rollback(async (tx) => {
    const invite = randomUUID();
    await tx`insert into workspace_invites(id,workspace_id,email,token,invited_by,person_id,member_identity_reason)
      values(${invite},${W},'direct-identity@fixture.invalid','direct-identity-validation-fixture-token',${A},${P},${why})`;
    await tx`insert into job_role_permission_overrides(workspace_id,role_id,permission_key,effect) values(${W},${R},${MANAGE},'deny')`;
    await login(tx);
    await denied(tx, () => tx`update workspace_invites set person_id=${P2} where id=${invite}`);
    await tx`select set_config('request.jwt.claims',${JSON.stringify({ sub: A, role: "service_role" })},true)`;
    await denied(tx, () => tx`update workspace_invites set person_id=${P2} where id=${invite}`);
    await denied(
      tx,
      () => tx`insert into workspace_invites(workspace_id,email,token,invited_by,person_id,member_identity_reason)
      values(${W},'forged-insert@fixture.invalid','forged-insert-service-claims-token',${A},${P2},${why})`,
    );
    await tx.unsafe("RESET ROLE");
    expect(
      (await tx`select person_id from workspace_invites where id=${invite}`)[0].person_id,
    ).toBe(P);
    await tx`delete from job_role_permission_overrides where role_id=${R} and permission_key=${MANAGE}`;
    await login(tx);
    await tx`update workspace_invites set person_id=${P2} where id=${invite}`;
    await tx.unsafe("RESET ROLE");
    expect(
      (await tx`select person_id from workspace_invites where id=${invite}`)[0].person_id,
    ).toBe(P2);
  }));

it("preserves reader owners ACLs and the global HR security fingerprint", async () => {
  const catalog = (
    await db`select jsonb_agg(jsonb_build_object('signature',p.oid::regprocedure::text,'owner',p.proowner,'acl',p.proacl,'security_definer',p.prosecdef,'config',p.proconfig) order by p.oid::regprocedure::text) value
      from pg_proc p where p.oid in('member_person_private.visible_people(uuid,text)'::regprocedure,'member_person_private.visible_person(uuid,uuid)'::regprocedure)`
  )[0].value;
  expect(catalog).toEqual(readerCatalogBefore);
  expect((await db`select member_person_private.security_fingerprint() value`)[0].value).toBe(
    securityFingerprintBefore,
  );
  expect(
    (
      await db`select encode(sha256(convert_to(pg_get_functiondef('public.shared_field_mask_row(text,jsonb)'::regprocedure),'UTF8')),'hex') value`
    )[0].value,
  ).toBe("c9c2521678d1ade147b6d1a52d5ab0486f9d3c039d1724ea6465ef3e88664a30");
});

it("keeps legacy own and team HR results while denying ungranted rows", async () =>
  rollback(async (tx) => {
    await tx`update people set owner_id=${V} where id=${P}`;
    await tx`update people set owner_id=${T} where id=${P2}`;
    const role = await viewerRole(tx, [
      "techpeople.people.view.own",
      "techpeople.people.update.own",
    ]);
    await login(tx, V);
    const own = await peopleReader(tx);
    expect(own).toEqual(await peopleReader(tx, true));
    expect(own.map((row: { id: string }) => row.id)).toEqual([P]);
    expect(await personReader(tx, P2)).toBeNull();
    await tx.unsafe("RESET ROLE");
    const group = randomUUID();
    await tx`insert into user_groups(id,workspace_id) values(${group},${W})`;
    await tx`insert into user_group_members(group_id,user_id) values(${group},${V}),(${group},${T})`;
    for (const key of ["techpeople.people.view.team", "techpeople.people.update.team"])
      await tx`insert into job_role_permission_overrides(workspace_id,role_id,permission_key,effect) values(${W},${role},${key},'grant')`;
    await login(tx, V);
    const team = await peopleReader(tx);
    expect(team).toEqual(await peopleReader(tx, true));
    expect(team.map((row: { id: string }) => row.id).sort()).toEqual([P, P2].sort());
    expect(await personReader(tx, PH)).toBeNull();
    expect(await personReader(tx, PB)).toBeNull();
  }));

it("does not let the workspace fast path defeat update deny or narrower own grants", async () =>
  rollback(async (tx) => {
    await tx`update people set owner_id=${V} where id=${P}`;
    const role = await viewerRole(tx, ["techpeople.people.view.workspace"]),
      set = randomUUID();
    await tx`insert into permission_sets(id,workspace_id,module) values(${set},${W},'fixture')`;
    await tx`insert into user_permission_sets(user_id,set_id,workspace_id) values(${V},${set},${W})`;
    await tx`insert into permission_set_items(set_id,permission_key) values(${set},'techpeople.people.update.workspace'),(${set},'techpeople.people.view.workspace')`;
    await tx`insert into job_role_permission_overrides(workspace_id,role_id,permission_key,effect) values(${W},${role},'techpeople.people.update.workspace','deny')`;
    await login(tx, V);
    expect(await peopleReader(tx)).toEqual([]);
    expect(await peopleReader(tx, true)).toEqual([]);
    expect(await personReader(tx)).toEqual(await personReader(tx, P, true));
    expect((await personReader(tx)).id).toBe(P);
    await tx.unsafe("RESET ROLE");
    await tx`update job_role_permission_overrides set effect='deny' where role_id=${role} and permission_key='techpeople.people.view.workspace'`;
    for (const key of ["techpeople.people.view.own", "techpeople.people.update.own"])
      await tx`insert into job_role_permission_overrides(workspace_id,role_id,permission_key,effect) values(${W},${role},${key},'grant')`;
    await login(tx, V);
    const own = await peopleReader(tx);
    expect(own).toEqual(await peopleReader(tx, true));
    expect(own.map((row: { id: string }) => row.id)).toEqual([P]);
    expect(await personReader(tx, P2)).toBeNull();
  }));

it("matches canonical name masking before filtering sorting and limiting", async () =>
  rollback(async (tx) => {
    const role = await viewerRole(tx, [
      "techpeople.people.view.workspace",
      "techpeople.people.update.workspace",
    ]);
    for (const mode of ["hidden", "masked", "readonly"]) {
      await tx.unsafe("RESET ROLE");
      await tx`delete from field_permission_rules where workspace_id=${W} and role_id=${role}`;
      await tx`insert into field_permission_rules(resource,field,mode,workspace_id,role_id) values('techpeople.people','full_name',${mode},${W},${role})`;
      await login(tx, V);
      const result = await peopleReader(tx, false, "Pessoa");
      expect(result).toEqual(await peopleReader(tx, true, "Pessoa"));
      expect(await personReader(tx)).toEqual(await personReader(tx, P, true));
      if (mode === "readonly")
        expect(result.some((row: { id: string }) => row.id === P)).toBe(true);
      else {
        expect(result).toEqual([]);
        expect(await personReader(tx)).toBeNull();
        expect(JSON.stringify(result)).not.toContain(P);
      }
    }
  }));

it("keeps read-only simulation read access while denying picker update access", async () =>
  rollback(async (tx) => {
    await viewerRole(tx, [
      "techpeople.people.view.workspace",
      "techpeople.people.update.workspace",
    ]);
    const session = randomUUID();
    await tx`insert into view_as_sessions(session_id,mode) values(${session},'role')`;
    await login(tx, V, "authenticated", session);
    expect(await peopleReader(tx)).toEqual([]);
    expect(await peopleReader(tx, true)).toEqual([]);
    expect((await personReader(tx)).id).toBe(P);
    expect(await personReader(tx)).toEqual(await personReader(tx, P, true));
  }));

it("fails closed on an unreviewed canonical value-transforming mask and restores instrumentation", async () =>
  rollback(async (tx) => {
    const definition = (
      await tx`select pg_get_functiondef('public.shared_field_mask_row(text,jsonb)'::regprocedure) value`
    )[0].value;
    const readerBefore = (
      await tx`select pg_get_functiondef('member_person_private.visible_people(uuid,text)'::regprocedure) value`
    )[0].value;
    try {
      await tx.unsafe(`CREATE OR REPLACE FUNCTION public.shared_field_mask_row(t text,j jsonb) RETURNS jsonb
        LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=public,pg_temp AS $$
        BEGIN
          IF j->>'full_name'='member-person-name-canary' THEN RETURN j;END IF;
          RETURN jsonb_set(j,ARRAY['full_name'],to_jsonb('transformed-name'::text));
        END $$`);
      await denied(
        tx,
        () =>
          tx.unsafe(
            readFileSync(
              "drizzle/migrations/0520_member_person_picker_visible_people_limit.sql",
              "utf8",
            ),
          ),
        "55000",
      );
      expect(
        (
          await tx`select pg_get_functiondef('member_person_private.visible_people(uuid,text)'::regprocedure) value`
        )[0].value,
      ).toBe(readerBefore);
      await login(tx);
      expect(await peopleReader(tx)).toEqual([]);
      expect(await personReader(tx)).toBeNull();
      expect((await peopleReader(tx, true))[0].label).toBe("transformed-name");
    } finally {
      await tx.unsafe("RESET ROLE");
      await tx.unsafe(definition);
      expect(
        (
          await tx`select pg_get_functiondef('public.shared_field_mask_row(text,jsonb)'::regprocedure) value`
        )[0].value,
      ).toBe(definition);
    }
  }));

it("bounds resolver work for 187 people 250 members and 2905 permission keys", async () =>
  rollback(async (tx) => {
    const initial = (
      await tx`select (select count(*)::int from workspace_members where workspace_id=${W}) members,
      (select count(*)::int from workspace_members where workspace_id=${W} and status='active') active,
      (select count(*)::int from people where workspace_id=${W}) people,
      (select count(*)::int from people where workspace_id=${W} and profile_id is not null) links,
      (select count(*)::int from permissions) keys`
    )[0];
    const memberId = (n: number) => "50000000-1111-4111-8111-" + String(n).padStart(12, "0");
    const personId = (n: number) => "60000000-1111-4111-8111-" + String(n).padStart(12, "0");
    await tx`insert into profiles(id,active_workspace_id,full_name) select ('50000000-1111-4111-8111-'||lpad(n::text,12,'0'))::uuid,${W},'Membro de escala '||n from generate_series(1,${250 - initial.members}) n`;
    await tx`insert into workspace_members(workspace_id,user_id,status) select ${W},('50000000-1111-4111-8111-'||lpad(n::text,12,'0'))::uuid,case when n<=${16 - initial.active} then 'active' else 'inactive' end from generate_series(1,${250 - initial.members}) n`;
    await tx`insert into people(id,workspace_id,owner_id,full_name) select ('60000000-1111-4111-8111-'||lpad(n::text,12,'0'))::uuid,${W},${A},'Pessoa escala '||lpad(n::text,4,'0') from generate_series(1,${187 - initial.people}) n`;
    for (let n = 1; n <= 7 - initial.links; n++)
      await tx`select member_person_private.set_identity(${W},${memberId(n + 16 - initial.active)},${personId(n)},'collaborator',${why},${A},'manual')`;
    for (let n = 8 - initial.links; n <= 158 - initial.links; n++)
      await tx`select member_person_private.set_identity(${W},${memberId(n + 16 - initial.active)},${personId(n)},'collaborator',${why},${A},'manual')`;
    await tx`insert into permissions(key) select 'scale.fixture.'||lpad(n::text,5,'0') from generate_series(1,${2905 - initial.keys}) n`;
    await tx.unsafe("SET LOCAL track_functions='all'");
    await login(tx);
    const maskBefore = await trackedCalls(tx, "public.shared_field_mask_row(text,jsonb)"),
      fallbackBefore = await trackedCalls(tx, "public.hr_record_access(text,text,uuid)");
    const pickerStart = performance.now();
    const options = await peopleReader(tx);
    const pickerDurationMs = performance.now() - pickerStart;
    expect(options).toHaveLength(187);
    expect((await trackedCalls(tx, "public.shared_field_mask_row(text,jsonb)")) - maskBefore).toBe(
      1,
    );
    expect(
      (await trackedCalls(tx, "public.hr_record_access(text,text,uuid)")) - fallbackBefore,
    ).toBe(0);
    await login(tx);
    const contextMaskBefore = await trackedCalls(tx, "public.shared_field_mask_row(text,jsonb)"),
      contextFallbackBefore = await trackedCalls(tx, "public.hr_record_access(text,text,uuid)");
    await login(tx);
    const contextStart = performance.now();
    const result = await context(tx, null);
    const contextDurationMs = performance.now() - contextStart;
    expect(result.links).toHaveLength(250);
    expect(result.links.filter((row: { person: unknown }) => row.person)).toHaveLength(158);
    expect(result.people).toHaveLength(187);
    expect(result.members).toHaveLength(200);
    const contextMaskCalls =
      (await trackedCalls(tx, "public.shared_field_mask_row(text,jsonb)")) - contextMaskBefore;
    expect(contextMaskCalls).toBe(2);
    expect(
      (await trackedCalls(tx, "public.hr_record_access(text,text,uuid)")) - contextFallbackBefore,
    ).toBe(0);
    await login(tx);
    const personContextStart = performance.now();
    const personResult = await context(tx, null, PH);
    const personContextDurationMs = performance.now() - personContextStart;
    expect(personResult.links).toHaveLength(1);
    expect(personResult.links[0].person.id).toBe(PH);
    expect(personResult.people).toHaveLength(187);
    expect(personResult.members).toHaveLength(200);
    const originalSql = sourceFunction(
      "drizzle/migrations/0520_member_person_picker_visible_people_limit.sql",
      "member_person_private.visible_people",
    );
    const sqlBody = originalSql
      .slice(originalSql.indexOf("AS $$") + 5, originalSql.lastIndexOf("$$"))
      .replace(/\bw\b/g, () => "$1::uuid")
      .replace(/\bp_search\b/g, () => "$2::text");
    await login(tx);
    await tx.unsafe("SET LOCAL ROLE techerp_api_subject");
    const explained = await tx.unsafe("EXPLAIN(ANALYZE,BUFFERS,VERBOSE,FORMAT JSON) " + sqlBody, [
      W,
      "",
    ]);
    const plan = explained[0]["QUERY PLAN"][0];
    const nodes: Record<string, unknown>[] = [];
    const visit = (node: Record<string, unknown>) => {
      nodes.push(node);
      for (const child of (node.Plans ?? []) as Record<string, unknown>[]) visit(child);
    };
    visit(plan.Plan);
    const workspaceGrants = nodes.filter(
      (node) =>
        node["Node Type"] === "ProjectSet" &&
        (node.Output as string[] | undefined)?.some((value) =>
          value.includes("hr_people_full_workspaces("),
        ),
    );
    expect(workspaceGrants).toHaveLength(3);
    expect(workspaceGrants.every((node) => Number(node["Actual Loops"]) <= 1)).toBe(true);
    console.info(
      "Member/person bounded read",
      JSON.stringify({
        people: 187,
        members: 250,
        permissionKeys: 2905,
        linked: 158,
        pickerMaskCalls: 1,
        contextMaskCalls,
        fallbackCalls: 0,
        workspaceGrantHashedSubplans: workspaceGrants.length,
        pickerDurationMs,
        contextDurationMs,
        personContextDurationMs,
        executionMs: plan["Execution Time"],
      }),
    );
  }));

it("lists every person up to 200 and stops there", async () =>
  rollback(async (tx) => {
    const initial = (await tx`select count(*)::int n from people where workspace_id=${W}`)[0].n;
    await tx`insert into people(id,workspace_id,owner_id,full_name) select ('70000000-3333-4111-8111-'||lpad(n::text,12,'0'))::uuid,${W},${A},'Pessoa limite '||lpad(n::text,4,'0') from generate_series(1,${205 - initial}) n`;
    await login(tx);
    expect(await peopleReader(tx)).toHaveLength(200);
    await login(tx);
    const found = (await peopleReader(tx, false, "Pessoa limite 0007")) as { label: string }[];
    expect(found).toHaveLength(1);
    expect(found[0]?.label).toBe("Pessoa limite 0007");
  }));

it("lists every member up to 200 and finds an account beyond the initial page", async () =>
  rollback(async (tx) => {
    await tx`insert into profiles(id,active_workspace_id,full_name) select ('80000000-4444-4111-8111-'||lpad(n::text,12,'0'))::uuid,${W},'Membro limite '||lpad(n::text,4,'0') from generate_series(1,205) n`;
    await tx`insert into workspace_members(workspace_id,user_id,status) select ${W},('80000000-4444-4111-8111-'||lpad(n::text,12,'0'))::uuid,'active' from generate_series(1,205) n`;
    await login(tx);
    const listed = (await tx`select member_person_context(${W},${T},null,'Membro limite') r`)[0].r;
    expect(listed.members).toHaveLength(200);
    await login(tx);
    const found = (await tx`select member_person_context(${W},${T},null,'Membro limite 0205') r`)[0]
      .r;
    expect(found.members).toHaveLength(1);
    expect(found.members[0].label).toBe("Membro limite 0205");
  }));

it("batches member-link visibility under techerp_api_subject with identical HR and mask rules", async () =>
  rollback(async (tx) => {
    const meta = (
      await tx`select r.rolname owner, p.prosecdef, p.proacl::text[] acl
        from pg_proc p join pg_roles r on r.oid=p.proowner
        where p.oid='member_person_private.visible_people_by_ids(uuid,uuid[])'::regprocedure`
    )[0];
    expect(meta).toMatchObject({ owner: "techerp_api_subject", prosecdef: true });
    expect(
      (
        await tx`select has_function_privilege('authenticated','member_person_private.visible_people_by_ids(uuid,uuid[])','EXECUTE') r`
      )[0].r,
    ).toBe(false);
    expect(
      (
        await tx`select has_function_privilege('anon','member_person_private.visible_people_by_ids(uuid,uuid[])','EXECUTE') r`
      )[0].r,
    ).toBe(false);
    // Arrange ownership before authenticating: the caller cannot rewrite an immutable origin.
    await tx`update people set owner_id=${V} where id=${P}`;
    await login(tx);
    await link(tx);
    await tx.unsafe("RESET ROLE");
    const role = await viewerRole(tx, [
      VIEW,
      "system.members.view.workspace",
      "techpeople.people.view.own",
    ]);
    await login(tx, V);
    const scoped = await context(tx, null);
    const byMember = new Map(
      (
        scoped.links as { memberId: string; linkStatus: string; person: { id: string } | null }[]
      ).map((row) => [row.memberId, row]),
    );
    expect(byMember.get(T)).toMatchObject({ linkStatus: "linked", person: { id: P } });
    expect(byMember.get(H)).toMatchObject({ linkStatus: "unavailable", person: null });
    await tx.unsafe("RESET ROLE");
    await tx`insert into field_permission_rules(resource,field,mode,workspace_id,role_id) values('techpeople.people','full_name','masked',${W},${role})`;
    await login(tx, V);
    const masked = await context(tx, null);
    const maskedT = (
      masked.links as { memberId: string; linkStatus: string; person: unknown }[]
    ).find((row) => row.memberId === T);
    expect(maskedT).toMatchObject({ linkStatus: "unavailable", person: null });
    expect(JSON.stringify(masked)).not.toContain("Pessoa disponível");
  }));
