// Disposable PostgreSQL platform with actual production permission and activity trigger functions.
// Never reads configured database URLs, user credentials or business records.
import postgres from "postgres";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";

const W = "aaaaaaaa-0000-4000-8000-00000000000a",
  B = "aaaaaaaa-0000-4000-8000-00000000000b";
const U = "10000000-0000-4000-8000-000000000002",
  O = "10000000-0000-4000-8000-000000000001",
  P = "10000000-0000-4000-8000-000000000003";
const R = "30000000-0000-4000-8000-0000000000a8";
const RB = "30000000-0000-4000-8000-0000000000b8";
const Q = "50000000-0000-4000-8000-000000000001",
  D = "50000000-0000-4000-8000-000000000002",
  L1 = "50000000-0000-4000-8000-000000000003",
  L2 = "50000000-0000-4000-8000-000000000004",
  L3 = "50000000-0000-4000-8000-000000000005",
  CAT = "50000000-0000-4000-8000-000000000006";

export function sourceFunction(file: string, name: string) {
  const source = readFileSync(file, "utf8");
  const qualified = name.includes(".") ? name : "public." + name;
  const escaped = qualified.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const definitions = Array.from(
    source.matchAll(
      new RegExp("CREATE(?:\\s+OR\\s+REPLACE)?\\s+FUNCTION\\s+" + escaped + "\\s*\\(", "gi"),
    ),
  );
  const definition = definitions.at(-1);
  if (!definition || definition.index === undefined)
    throw Error("Missing production function: " + name);
  const tail = source.slice(definition.index),
    opening = /\bAS\s+(\$[a-z_]*\$)/i.exec(tail);
  if (!opening) throw Error("Missing SQL function body: " + name);
  const end = tail.indexOf(opening[1], opening.index + opening[0].length);
  if (end < 0) throw Error("Incomplete SQL function: " + name);
  return tail.slice(0, end + opening[1].length) + ";";
}

export async function createTechnicalScopeFixture(options: { applyFollowups?: boolean } = {}) {
  const docker =
    process.platform === "darwin"
      ? "/Applications/Docker.app/Contents/Resources/bin/docker"
      : "docker";
  const image = "postgres@sha256:266d3c257594e195b309ae9d1805e54c788f1d7b375f56bf6c367aac6c917e7b";
  const container = "techerp-technical-followups-ci-" + randomUUID();
  const native = process.platform === "darwin" && process.env.TECHERP_NATIVE_PG === "1";
  const pgBin = "/Applications/Postgres.app/Contents/Versions/16/bin/";
  let nativeStarted = false,
    started = false,
    endpoint = "",
    temporary = "";
  let db: ReturnType<typeof postgres>;
  const dockerRun = (...args: string[]) =>
    execFileSync(docker, ["--host", endpoint, ...args], {
      encoding: "utf8",
      timeout: 90000,
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  async function close() {
    if (db) await db.end();
    if (started) dockerRun("rm", "-f", "-v", container);
    if (nativeStarted)
      execFileSync(pgBin + "pg_ctl", ["-D", join(temporary, "data"), "-m", "fast", "-w", "stop"], {
        stdio: "pipe",
        timeout: 15000,
      });
    if (temporary) rmSync(temporary, { recursive: true, force: true });
  }
  const key = (a: string) =>
    "techsales.technical_scope." + a + (a === "assign" ? ".workspace" : ".own");
  const scope = () => ({
    version: 2,
    general: {
      objective: "Escopo técnico do aplicativo",
      expected_result: "",
      deliverables: "",
      acceptance: "",
      timeline: "",
      client_responsibilities: "",
      general_exclusions: "",
    },
    services: [
      {
        id: L1,
        name: "Aplicativo",
        origin: "item",
        service_catalog_id: CAT,
        serviceType: "fabrica_software",
        modality: "fixed_price",
        answers: { features: "Autenticação e cadastros" },
        freeNotes: "",
        modalityNotes: "",
      },
    ],
    archivedServices: [],
  });
  const payload = () => ({
    dealId: D,
    quoteId: Q,
    proposalId: null,
    title: "Preparar escopo do aplicativo",
    question: "Precisamos detalhar funcionalidades e critérios de aceite.",
    assigneeId: O,
    firstResponseDueAt: "2036-01-01T12:00:00Z",
    deliveryDueAt: "2036-01-02T12:00:00Z",
    urgent: true,
    initialScope: scope(),
  });
  async function claims(tx: postgres.TransactionSql, actor: string, readOnly = false) {
    await tx.unsafe("RESET ROLE");
    const session = randomUUID();
    if (readOnly) await tx`insert into view_as_sessions(session_id,mode)values(${session},'role')`;
    await tx`select set_config('request.jwt.claims',${JSON.stringify({ sub: actor, role: "authenticated", session_id: session })},true)`;
    await tx.unsafe("SET LOCAL ROLE authenticated");
  }
  async function subject<T>(
    fn: (tx: postgres.TransactionSql) => Promise<T>,
    opt: TechnicalScopeFixtureOptions = {},
  ) {
    const rollback = new Error("fixture rollback");
    let result: T | undefined;
    try {
      await db.begin(async (tx) => {
        for (const [ws, role] of [
          [W, R],
          [B, RB],
        ]) {
          if (!opt.missing)
            for (const a of ["view", "create", "update", "assign"])
              await tx`insert into job_role_permission_overrides(workspace_id,role_id,permission_key,effect)values(${ws},${role},${key(a)},${opt.deny && a === "create" ? "deny" : "grant"})`;
          for (const r of ["deals", "quotes", "proposals"])
            await tx`insert into job_role_permission_overrides(workspace_id,role_id,permission_key,effect)values(${ws},${role},${"techsales." + r + ".view.workspace"},'grant')`;
          await tx`insert into job_role_permission_overrides(workspace_id,role_id,permission_key,effect)values(${ws},${role},'techsales.proposals.create.own','grant')`;
        }
        await tx`update profiles set active_workspace_id=${opt.workspace ?? W} where id=${U}`;
        if (opt.inactive)
          await tx`update workspace_members set status='inactive'where user_id=${U}`;
        // Setup is independently authorized fixture data; no business permissions are granted by migration.
        await tx`insert into deal_technical_scope_settings(workspace_id,manager_id,updated_by)values(${W},${O},${U})`;
        await claims(tx, U, opt.readOnly);
        result = await fn(tx);
        throw rollback;
      });
    } catch (e) {
      if (e !== rollback) throw e;
    }
    return result as T;
  }
  async function create(
    tx: postgres.TransactionSql,
    data: unknown = payload(),
    operation = randomUUID(),
  ) {
    const rows =
      await tx`select deal_technical_scope_create(${operation}::uuid,${tx.json(data as postgres.JSONValue)}::jsonb) result`;
    return rows[0].result;
  }
  async function manage(
    tx: postgres.TransactionSql,
    id: string,
    version: number,
    action: string,
    data: unknown,
    operation = randomUUID(),
  ) {
    const rows =
      await tx`select deal_technical_scope_manage(${id}::uuid,${version},${operation}::uuid,${action},${tx.json(data as postgres.JSONValue)}::jsonb) result`;
    return rows[0].result;
  }

  try {
    if (native) {
      temporary = mkdtempSync(join(tmpdir(), "techerp-journey-pg-"));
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
          "-k " + temporary + " -h '' -F",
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
      ["0031_workspace_members_status_inactive", "is_workspace_member"],
      ["0120_activities_team_scope_active_membership", "my_team_member_pairs"],
      ["0046_view_as_role_only_readonly", "is_read_only_view"],
      ["0249_permission_introspection_boundary", "permission_metadata_access"],
      ["0249_permission_introspection_boundary", "user_effective_permissions"],
      ["0249_permission_introspection_boundary", "work_subject_context"],
      ["0216_work_core_prepare", "work_access_context"],
      ["0216_work_core_prepare", "work_context_access"],
      ["0222_order4_sales_prepare", "sales_access_context"],
      ["0222_order4_sales_prepare", "sales_context_access"],
      ["0222_order4_sales_prepare", "sales_record_context_access"],
      ["0222_order4_sales_prepare", "sales_record_access"],
    ])
      await db.unsafe(sourceFunction("drizzle/migrations/" + file + ".sql", name));
    await db.unsafe(readFileSync("tests/fixtures/contract-proposal.sql", "utf8"));
    await db.unsafe(`ALTER TABLE profiles ADD COLUMN created_at timestamptz DEFAULT now();
    ALTER TABLE deals ADD COLUMN name text,ADD COLUMN deleted_at timestamptz,ADD COLUMN amount numeric,ADD COLUMN description text;
    ALTER TABLE people ADD COLUMN status text DEFAULT 'active',ADD COLUMN archived boolean DEFAULT false,ADD COLUMN hire_date date;
    ALTER TABLE hiring_engagements ADD COLUMN id uuid,ADD COLUMN workspace_id uuid,ADD COLUMN person_id uuid,ADD COLUMN model_version_id uuid,ADD COLUMN job_id uuid,ADD COLUMN status text,ADD COLUMN starts_at date,ADD COLUMN ends_at date;
    CREATE TABLE hiring_access_grants(set_id uuid,user_id uuid,workspace_id uuid,engagement_id uuid,revoked_at timestamptz);
    CREATE TABLE hiring_access_model_versions(id uuid,role_id uuid);
    CREATE TABLE ats_jobs(id uuid,hiring_role_id uuid);
    ALTER TABLE service_catalog ADD COLUMN code text;
    ALTER TABLE proposals ADD COLUMN variables jsonb DEFAULT '{}';
    CREATE TABLE quotes(id uuid PRIMARY KEY,workspace_id uuid,deal_id uuid,owner_id uuid,assigned_to uuid,total_amount numeric);
    ALTER TABLE deals ENABLE ROW LEVEL SECURITY;ALTER TABLE quotes ENABLE ROW LEVEL SECURITY;
    GRANT SELECT ON deals,quotes,deal_line_items,quote_line_items,service_catalog TO authenticated;
    GRANT SELECT(variables) ON proposals TO authenticated;
    CREATE POLICY deal_view ON deals FOR SELECT TO authenticated USING(sales_context_access((SELECT sales_access_context()),workspace_id,'techsales.deals','view',ARRAY[coalesce(assigned_to,owner_id)]));
    CREATE POLICY quote_view ON quotes FOR SELECT TO authenticated USING(sales_context_access((SELECT sales_access_context()),workspace_id,'techsales.quotes','view',ARRAY[coalesce(assigned_to,owner_id)]));
    CREATE POLICY proposal_view ON proposals FOR SELECT TO authenticated USING(sales_context_access((SELECT sales_access_context()),workspace_id,'techsales.proposals','view',ARRAY[coalesce(assigned_to,owner_id)]));
    INSERT INTO sales_resource_catalog VALUES('quotes','techsales.quotes',ARRAY['assigned_to','owner_id'],false,NULL,NULL,'id'),('proposals','techsales.proposals',ARRAY['assigned_to','owner_id'],false,NULL,NULL,'id');
  `);
    for (const [file, name] of [
      ["0321_hiring_lifecycle", "hiring_set_live"],
      ["0315_hiring_role_restrictions", "hiring_restricted_roles"],
      ["0315_hiring_role_restrictions", "techerp_api.effective_permissions_unchecked"],
      ["0491_proposal_service_scope_atomic", "proposal_service_scope_validate"],
      ["0491_proposal_service_scope_atomic", "proposal_service_scope_public"],
    ])
      await db.unsafe(sourceFunction("drizzle/migrations/" + file + ".sql", name));
    await db.unsafe(
      `REVOKE ALL ON FUNCTION public.proposal_service_scope_public(jsonb),public.proposal_service_scope_validate(jsonb,jsonb,uuid,uuid,uuid),public.work_subject_context(uuid,uuid),public.permission_metadata_access(uuid,uuid),public.sales_record_context_access(jsonb,text,uuid,text,integer),techerp_api.effective_permissions_unchecked(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role`,
    );

    await db.unsafe(readFileSync("tests/fixtures/technical-scope-activities.sql", "utf8"));
    for (const [file, name] of [
      [
        "drizzle/migrations/0112_workspace_default_active_membership.sql",
        "default_workspace_for_user",
      ],
      ["drizzle/migrations/0047_view_as_role_test_records.sql", "current_role_test_session"],
      ["drizzle/migrations/0047_view_as_role_test_records.sql", "is_test_record"],
      ["drizzle/migrations/0186_phone_e164_standard.sql", "crm_is_derivation_backfill"],
      [
        "supabase/migrations/20260527010039_b86aafc5-9783-487b-97e5-0186fcb677eb.sql",
        "is_platform_admin",
      ],
      ["drizzle/migrations/0393_notification_deliveries.sql", "techerp_api.notification_service"],
    ])
      await db.unsafe(sourceFunction(file, name));
    // Match the managed production migrator: owner/CREATEROLE, never SUPERUSER.
    // Ownership is transferred only inside this disposable synthetic cluster.
    await db.unsafe(`CREATE ROLE technical_scope_migrator NOLOGIN NOSUPERUSER CREATEROLE INHERIT;
    GRANT authenticated TO technical_scope_migrator WITH ADMIN OPTION;
    DO $$BEGIN EXECUTE format('GRANT CREATE ON DATABASE %I TO technical_scope_migrator',current_database());END $$;
    ALTER SCHEMA public OWNER TO technical_scope_migrator;
    ALTER SCHEMA techerp_api OWNER TO technical_scope_migrator;
    DO $$DECLARE f regprocedure;t regclass;BEGIN
      FOR f IN SELECT p.oid::regprocedure FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname IN('public','techerp_api') LOOP
        EXECUTE format('ALTER FUNCTION %s OWNER TO technical_scope_migrator',f);
      END LOOP;
      FOR t IN SELECT c.oid::regclass FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind='r' LOOP
        EXECUTE format('ALTER TABLE %s OWNER TO technical_scope_migrator',t);
      END LOOP;
    END $$;
    SET ROLE technical_scope_migrator;`);
    await db.unsafe(
      readFileSync("drizzle/migrations/0493_deal_technical_scope_requests.sql", "utf8"),
    );
    if (options.applyFollowups !== false)
      await db.unsafe(
        readFileSync("drizzle/migrations/0494_technical_scope_followups.sql", "utf8"),
      );
    await db.unsafe("RESET ROLE");
    await db`insert into workspaces(id)values(${W}),(${B})`;
    await db`insert into profiles(id,active_workspace_id,full_name)values(${U},${W},'Comercial'),(${O},${W},'Técnico'),(${P},${W},'Outro técnico')`;
    await db`insert into workspace_members(workspace_id,user_id)values(${W},${U}),(${B},${U}),(${W},${O}),(${W},${P})`;
    await db`insert into job_roles(id,workspace_id)values(${R},${W}),(${RB},${B}),(${Q},${W}),(${L3},${W})`;
    await db`insert into user_job_roles(role_id,user_id,workspace_id,owner_id)values(${R},${U},${W},${U}),(${RB},${U},${B},${U}),(${Q},${O},${W},${O}),(${L3},${P},${W},${P})`;
    for (const [role, actor] of [
      [Q, O],
      [L3, P],
    ]) {
      for (const action of ["view", "update"])
        await db`insert into job_role_permission_overrides(workspace_id,role_id,permission_key,effect)values(${W},${role},${"techsales.technical_scope_reply." + action + ".own"},'grant')`;
      void actor;
    }
    await db`insert into service_catalog(id,workspace_id,name,code)values(${CAT},${W},'Fábrica de Software','fabrica_software')`;
    await db`insert into deals(id,workspace_id,owner_id,name,amount,description)values(${D},${W},${U},'Aplicativo',987654.32,'SALE_FINANCIAL_SECRET')`;
    await db`insert into quotes(id,workspace_id,deal_id,owner_id,total_amount)values(${Q},${W},${D},${U},987654.32)`;
    await db`insert into quote_line_items(id,workspace_id,quote_id,name,position,service_catalog_id,quantity,unit,unit_price,description)values(${L1},${W},${Q},'Aplicativo',1,${CAT},170,'h',987654.32,'PURCHASE_MARGIN_SECRET')`;
    await db`insert into deal_line_items(id,workspace_id,deal_id,name,position,service_catalog_id,quantity,unit,unit_price)values(${L2},${W},${D},'Aplicativo',1,${CAT},261,'h',987654.32)`;
    await db`insert into proposals(id,workspace_id,owner_id,title,body,version,status,locked,quote_id,deal_id,variables)values(${P},${W},${U},'Proposta','PROPOSAL_BODY_FINANCIAL_SECRET',1,'draft',false,${Q},${D},${db.json({ service_scope: scope(), private_purchase: "PURCHASE_PRIVATE_SECRET" })})`;

    return {
      db,
      close,
      ids: { W, B, U, O, P, R, RB, Q, D, L1, L2, L3, CAT },
      scope,
      payload,
      claims,
      subject,
      create,
      manage,
    };
  } catch (error) {
    await close();
    throw error;
  }
}
export type TechnicalScopeFixture = Awaited<ReturnType<typeof createTechnicalScopeFixture>>;
export type TechnicalScopeFixtureOptions = {
  missing?: boolean;
  deny?: boolean;
  inactive?: boolean;
  workspace?: string;
  readOnly?: boolean;
};
