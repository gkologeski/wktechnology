import { performance } from "node:perf_hooks";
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
const container = "techerp-allocation-ci-" + randomUUID();
const W = "aaaaaaaa-0000-4000-8000-00000000000a",
  B = "aaaaaaaa-0000-4000-8000-00000000000b";
const U = "10000000-0000-4000-8000-000000000002",
  O = "10000000-0000-4000-8000-000000000001";
const R = "30000000-0000-4000-8000-0000000000a8";
const native = process.platform === "darwin" && process.env.TECHERP_NATIVE_PG === "1";
const pgBin = "/Applications/Postgres.app/Contents/Versions/16/bin/";
let nativeStarted = false;
let endpoint = "",
  temporary = "",
  started = false;
let db: ReturnType<typeof postgres>;
let clientOptions: postgres.Options<Record<string, postgres.PostgresType>>;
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
beforeAll(async () => {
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
  await db.unsafe(`CREATE SCHEMA extensions;CREATE EXTENSION pgcrypto SCHEMA extensions;
    ALTER TABLE profiles ADD COLUMN full_name text;
    ALTER TABLE job_roles ADD COLUMN restricted_visibility boolean DEFAULT false;
    ALTER TABLE deals ADD COLUMN name text,ADD COLUMN deleted_at timestamptz,ADD COLUMN company_id uuid,ADD COLUMN legal_entity_id uuid;
    CREATE TABLE legal_entities(id uuid PRIMARY KEY,workspace_id uuid,active boolean DEFAULT true);
    CREATE TABLE contracts(id uuid PRIMARY KEY,workspace_id uuid,owner_id uuid,assigned_to uuid,role text,parent_contract_id uuid,legal_entity_id uuid,contracting_legal_entity_id uuid,counterparty_company_id uuid,counterparty_contact_id uuid,counterparty_kind text DEFAULT 'company',hiring_person_id uuid,currency text,number text,title text,status text,deal_id uuid,document_kind text DEFAULT 'main',created_at timestamptz DEFAULT now(),body_html text,total_value numeric);
    CREATE TABLE services(id uuid PRIMARY KEY,workspace_id uuid,contract_id uuid,legal_entity_id uuid,name text,quantity numeric,unit_price numeric);
    CREATE TABLE projects(id uuid PRIMARY KEY,workspace_id uuid,owner_id uuid,assigned_to uuid,name text,status text,contract_id uuid,service_id uuid,deal_id uuid,company_id uuid);
    CREATE TABLE project_deal_links(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),workspace_id uuid,project_id uuid,deal_id uuid,delivery_group_key text,UNIQUE(project_id,deal_id),UNIQUE(deal_id,delivery_group_key));
    CREATE INDEX project_deal_links_project_idx ON project_deal_links(project_id);
    CREATE TABLE work_resource_catalog(resource text PRIMARY KEY,table_name name,responsible_columns text[],parent_column name,parent_resource text,shared boolean);
    INSERT INTO work_resource_catalog VALUES('techcontracts.contracts','contracts',ARRAY['assigned_to','owner_id'],NULL,NULL,false),('techprojects.projects','projects',ARRAY['assigned_to','owner_id'],NULL,NULL,false);
    CREATE TABLE allocation_fixture_visibility(kind text,id uuid,PRIMARY KEY(kind,id));
    GRANT SELECT ON allocation_fixture_visibility TO authenticated;
    CREATE TABLE financial_entries(id uuid PRIMARY KEY,contract_id uuid,amount numeric);
    CREATE TABLE esign_documents(id uuid PRIMARY KEY,contract_id uuid,body text,content_hash text,status text);
    CREATE TABLE contract_attachments(id uuid PRIMARY KEY,contract_id uuid,file_name text,sha256 text,source_stamp text);
    CREATE TABLE project_time_entries(id uuid PRIMARY KEY,project_id uuid,hours numeric);
  `);
  for (const [file, name] of [
    ["0031_workspace_members_status_inactive.sql", "is_workspace_member"],
    ["0031_workspace_members_status_inactive.sql", "current_user_workspaces"],
    ["0100_admin_of_requires_active_member.sql", "is_workspace_admin_of"],
    ["0127_rbac_wk_vis_local_per_role.sql", "user_effective_permissions"],
    ["0120_activities_team_scope_active_membership.sql", "my_team_member_pairs"],
    ["0046_view_as_role_only_readonly.sql", "is_read_only_view"],
    ["0216_work_core_prepare.sql", "work_access_context"],
    ["0218_order3_completion_prepare.sql", "work_action_prefix"],
    ["0218_order3_completion_prepare.sql", "work_context_access"],
    ["0218_order3_completion_prepare.sql", "work_record_context_access"],
    ["0218_order3_completion_prepare.sql", "work_record_access"],
    ["0218_order3_completion_prepare.sql", "work_deal_context_access"],
    ["0218_order3_completion_prepare.sql", "work_commercial_reference_allowed"],
    ["0219_order3_completion_activate.sql", "project_visible_to_current_user"],
    ["0223_order4_sales_activate.sql", "deal_visible_to_current_user"],
    ["0222_order4_sales_prepare.sql", "sales_access_context"],
    ["0222_order4_sales_prepare.sql", "sales_context_access"],
  ])
    await db.unsafe(sourceFunction("drizzle/migrations/" + file, name));
  await db.unsafe(
    sourceFunction(
      "supabase/migrations/20260702201807_dbc392d9-6c74-4c4e-a34f-e3949206f95f.sql",
      "user_has_permission",
    ),
  );
  const sales = readFileSync("drizzle/migrations/0222_order4_sales_prepare.sql", "utf8");
  const tail = sales.slice(
    sales.lastIndexOf("CREATE OR REPLACE FUNCTION public.sales_record_access("),
  );
  await db.unsafe(tail.slice(0, tail.indexOf("END $$;") + 7));
  // Load the existing canonical context-bearing resolver used in production;
  // its authenticated caller still cannot access the allocation-private schema.
  await db.unsafe(
    readFileSync("drizzle/migrations/0328_sales_capabilities_single_context.sql", "utf8"),
  );
  await db.unsafe(`GRANT SELECT,UPDATE ON contracts TO authenticated;GRANT SELECT ON projects,deals,project_deal_links TO authenticated;
    ALTER TABLE contracts ENABLE ROW LEVEL SECURITY;ALTER TABLE projects ENABLE ROW LEVEL SECURITY;ALTER TABLE deals ENABLE ROW LEVEL SECURITY;ALTER TABLE project_deal_links ENABLE ROW LEVEL SECURITY;
    CREATE POLICY contracts_read ON contracts FOR SELECT TO authenticated USING(work_record_access('techcontracts.contracts',id,'view'));
    CREATE POLICY contracts_update ON contracts FOR UPDATE TO authenticated USING(work_record_access('techcontracts.contracts',id,'update'));
    CREATE POLICY projects_read ON projects FOR SELECT TO authenticated USING(work_record_access('techprojects.projects',id,'view'));
    CREATE POLICY deals_read ON deals FOR SELECT TO authenticated USING(sales_context_access(sales_access_context(),workspace_id,'techsales.deals','view',ARRAY[coalesce(assigned_to,owner_id)]));
    CREATE POLICY project_deals_read ON project_deal_links FOR SELECT TO authenticated USING(workspace_id IN(SELECT public.current_user_workspaces()) AND(public.deal_visible_to_current_user(deal_id) OR public.project_visible_to_current_user(project_id)));
    CREATE POLICY work_delivery_link_view ON project_deal_links AS RESTRICTIVE FOR SELECT TO authenticated USING(workspace_id=(work_access_context()->>'workspace')::uuid AND work_record_access('techprojects.projects',project_id,'view') AND work_commercial_reference_allowed('deals',deal_id));
    CREATE POLICY contracts_hidden ON contracts AS RESTRICTIVE FOR SELECT TO authenticated USING(NOT EXISTS(SELECT 1 FROM allocation_fixture_visibility v WHERE v.kind='contract' AND v.id=contracts.id));
    CREATE POLICY contracts_write_hidden ON contracts AS RESTRICTIVE FOR UPDATE TO authenticated USING(NOT EXISTS(SELECT 1 FROM allocation_fixture_visibility v WHERE v.kind='contract_update' AND v.id=contracts.id));
    CREATE POLICY projects_hidden ON projects AS RESTRICTIVE FOR SELECT TO authenticated USING(NOT EXISTS(SELECT 1 FROM allocation_fixture_visibility v WHERE v.kind='project' AND v.id=projects.id));
    CREATE POLICY deals_hidden ON deals AS RESTRICTIVE FOR SELECT TO authenticated USING(NOT EXISTS(SELECT 1 FROM allocation_fixture_visibility v WHERE v.kind='deal' AND v.id=deals.id));
    CREATE POLICY project_links_hidden ON project_deal_links AS RESTRICTIVE FOR SELECT TO authenticated USING(NOT EXISTS(SELECT 1 FROM allocation_fixture_visibility v WHERE v.kind='project_link' AND v.id=project_deal_links.id));
  `);
  await db.unsafe(readFileSync("drizzle/migrations/0464_purchase_contract_sales.sql", "utf8"));
  await db.unsafe(`GRANT EXECUTE ON FUNCTION contract_purchase_sale_set(uuid,uuid,boolean) TO service_role;
    GRANT INSERT,UPDATE,DELETE ON contract_purchase_sales TO authenticated;
    CREATE POLICY broad_raw_fixture ON contract_purchase_sales FOR ALL TO authenticated USING(true) WITH CHECK(true);
    CREATE ROLE allocation_fixture_executor NOLOGIN NOSUPERUSER BYPASSRLS;
    GRANT techerp_api_subject TO allocation_fixture_executor;
  `);
  const [pre] =
    await db`select oid,proowner,proacl,proconfig from pg_proc where oid='contract_purchase_sale_set(uuid,uuid,boolean)'::regprocedure`;
  await db.unsafe(readFileSync("drizzle/migrations/0504_purchase_project_allocations.sql", "utf8"));
  const optimizedFunctions = [
    "purchase_allocations_private.visible_targets(uuid,jsonb)",
    "purchase_allocations_private.graph_valid(contracts,jsonb)",
  ];
  const beforeOptimization =
    await db`select oid,proowner,proacl,proconfig,prosecdef,provolatile,proparallel,procost,prorows
    from pg_proc where oid=any(${optimizedFunctions}::regprocedure[]) order by oid`;
  await db.unsafe(
    readFileSync("drizzle/migrations/0505_purchase_allocation_context_reuse.sql", "utf8"),
  );
  expect(
    await db`select oid,proowner,proacl,proconfig,prosecdef,provolatile,proparallel,procost,prorows
      from pg_proc where oid=any(${optimizedFunctions}::regprocedure[]) order by oid`,
  ).toEqual(beforeOptimization);
  const [post] =
    await db`select oid,proowner,proacl,proconfig from pg_proc where oid='contract_purchase_sale_set(uuid,uuid,boolean)'::regprocedure`;
  expect(post).toEqual(pre);
  // The executor deliberately mirrors managed non-superuser/BYPASSRLS postgres:
  // it must possess EXECUTE on subject-owned helpers after the bulk revocation.
  await db.unsafe(`GRANT USAGE ON SCHEMA purchase_allocations_private TO allocation_fixture_executor;
    GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public,purchase_allocations_private TO allocation_fixture_executor;
    GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public,purchase_allocations_private TO allocation_fixture_executor;
    REVOKE EXECUTE ON FUNCTION purchase_allocations_private.visible_contract(uuid),purchase_allocations_private.visible_project(uuid),purchase_allocations_private.visible_deal(uuid),purchase_allocations_private.writable_contract(uuid),purchase_allocations_private.project_has_deal(uuid,uuid),purchase_allocations_private.visible_targets(uuid,jsonb),purchase_allocations_private.project_deals_visible(uuid,jsonb) FROM allocation_fixture_executor;
  `);
  await db`insert into workspaces(id,created_by) values(${W},${O}),(${B},${O})`;
  await db`insert into profiles(id,active_workspace_id,full_name) values(${U},${W},'Allocation QA'),(${O},${W},'Fixture owner')`;
  await db`insert into workspace_members(workspace_id,user_id) values(${W},${U}),(${B},${U})`;
  await db`insert into job_roles(id,workspace_id) values(${R},${W})`;
  await db`insert into user_job_roles(role_id,user_id,workspace_id,owner_id) values(${R},${U},${W},${U})`;
  await db`insert into legal_entities(id,workspace_id) values(${L},${W}),(${M},${W})`;
  await db`insert into contracts(id,workspace_id,owner_id,role,parent_contract_id,legal_entity_id,counterparty_company_id,currency,number,title,status,body_html,total_value) values(${C},${W},${U},'client',${S},${L},${V},'BRL','BUY-1','Compra QA','awaiting_signature','SUPPLIER_ONLY_DOCUMENT',17000),(${S},${W},${U},'provider',null,${L},${CUSTOMER},'BRL','SELL-1','Venda QA','active','CUSTOMER_ONLY_DOCUMENT',26100),(${T},${W},${U},'provider',null,${L},${CUSTOMER},'BRL','SELL-2','Aditivo QA','active','CUSTOMER_PRICE_SECRET',11100)`;
  await db`update contracts set deal_id=${D} where id=${S}`;
  await db`update contracts set deal_id=${E},document_kind='amendment' where id=${T}`;
  await db`insert into deals(id,workspace_id,owner_id,name,company_id,legal_entity_id) values(${D},${W},${U},'Venda principal',${CUSTOMER},${L}),(${E},${W},${U},'Aditivo',${CUSTOMER},${L})`;
  await db`insert into services(id,workspace_id,contract_id,name,quantity,unit_price) values(${SERVICE},${W},${S},'Consultoria',261,100)`;
  await db`insert into projects(id,workspace_id,owner_id,name,status,contract_id,service_id,deal_id,company_id) values(${J},${W},${U},'Projeto cliente','active',${S},${SERVICE},${D},${CUSTOMER}),(${K},${W},${U},'Projeto interno','draft',null,null,null,null)`;
  await db`insert into project_deal_links(workspace_id,project_id,deal_id,delivery_group_key) values(${W},${J},${E},'same-project')`;
  await db`insert into financial_entries values(${randomUUID()},${C},17000)`;
  await db`insert into esign_documents values(${randomUUID()},${C},'SUPPLIER_ONLY_DOCUMENT','signed-original-hash','sent')`;
  await db`insert into contract_attachments values(${randomUUID()},${C},'cronograma.pdf','immutable-sha','original-stamp')`;
  await db`insert into project_time_entries values(${randomUUID()},${J},18)`;
}, 120000);

afterAll(async () => {
  if (db) await db.end();
  if (started) dockerRun("rm", "-f", "-v", container);
  if (nativeStarted)
    execFileSync(pgBin + "pg_ctl", ["-D", join(temporary, "data"), "-m", "fast", "-w", "stop"], {
      stdio: "pipe",
      timeout: 15000,
    });
  if (temporary) rmSync(temporary, { recursive: true, force: true });
}, 30000);
const C = "50000000-0000-4000-8000-000000000001",
  S = "50000000-0000-4000-8000-000000000002",
  T = "50000000-0000-4000-8000-000000000003";
const J = "60000000-0000-4000-8000-000000000001",
  K = "60000000-0000-4000-8000-000000000002";
const D = "70000000-0000-4000-8000-000000000001",
  E = "70000000-0000-4000-8000-000000000002";
const L = "80000000-0000-4000-8000-000000000001",
  M = "80000000-0000-4000-8000-000000000002",
  SERVICE = "90000000-0000-4000-8000-000000000001";
const V = "90000000-0000-4000-8000-000000000002",
  CUSTOMER = "90000000-0000-4000-8000-000000000003";
const VIEW = "techcontracts.purchase_allocations.view.workspace",
  MANAGE = "techcontracts.purchase_allocations.manage.workspace";
const keys = [
  "techcontracts.contracts.view.workspace",
  "techcontracts.contracts.update.workspace",
  "techprojects.projects.view.workspace",
  "techsales.deals.view.workspace",
  VIEW,
  MANAGE,
];
async function subject(
  fn: (tx: postgres.TransactionSql) => Promise<void>,
  options: {
    missing?: string;
    deny?: string;
    foreign?: boolean;
    inactive?: boolean;
    readOnly?: boolean;
  } = {},
) {
  const rollback = Error("allocation fixture rollback");
  try {
    await db.begin(async (tx) => {
      await tx`update profiles set active_workspace_id=${options.foreign ? B : W} where id=${U}`;
      if (options.inactive)
        await tx`update workspace_members set status='inactive' where workspace_id=${W} and user_id=${U}`;
      for (const key of keys)
        if (key !== options.missing)
          await tx`insert into job_role_permission_overrides(workspace_id,role_id,permission_key,effect) values(${W},${R},${key},${key === options.deny ? "deny" : "grant"})`;
      if (options.deny) {
        const set = randomUUID();
        await tx`insert into permission_sets(id,workspace_id,module) values(${set},${W},'techcontracts')`;
        await tx`insert into user_permission_sets(user_id,set_id,workspace_id) values(${U},${set},${W})`;
        await tx`insert into permission_set_items(set_id,permission_key) values(${set},${options.deny})`;
      }
      const session = randomUUID();
      if (options.readOnly)
        await tx`insert into view_as_sessions(session_id,mode) values(${session},'role')`;
      await tx`select set_config('request.jwt.claims',${JSON.stringify({ sub: U, role: "authenticated", session_id: session })},true)`;
      await tx.unsafe("SET LOCAL ROLE authenticated");
      await fn(tx);
      throw rollback;
    });
  } catch (e) {
    if (e !== rollback) throw e;
  }
}
const plan = (basisPoints: number | null = 7000) => [{ projectId: J, basisPoints, deals: [] }];
const save = async (
  tx: postgres.TransactionSql,
  items: unknown = plan(),
  revision = 0,
  request = randomUUID(),
  reason = "Explicit project allocation",
) =>
  (
    await tx`select contract_purchase_allocation_save(${C},${revision},${request},${reason},${tx.json(items as postgres.JSONValue)}::jsonb) result`
  )[0].result;
const context = async (tx: postgres.TransactionSql) =>
  (await tx`select contract_purchase_allocation_context(${C}) result`)[0].result;
async function rejected(tx: postgres.TransactionSql, fn: () => Promise<unknown>, code: string) {
  await expect(tx.savepoint(async () => fn())).rejects.toMatchObject({ code });
}

it.each([
  ["allowed", {}, true],
  ["missing key", { missing: "techsales.deals.view.workspace" }, false],
  ["explicit deny", { deny: "techsales.deals.view.workspace" }, false],
  ["foreign workspace", { foreign: true }, false],
  ["inactive member", { inactive: true }, false],
] as const)(
  "matches the canonical deal resolver with reused context for %s",
  async (_, options, allowed) => {
    await subject(async (tx) => {
      const [row] = await tx`with caller as materialized(select public.sales_access_context() ctx)
      select public.sales_record_access('deals',${D},'view') fresh,
        sales_private.record_access_ctx(caller.ctx,'deals',${D},'view') reused from caller`;
      expect(row).toEqual({ fresh: allowed, reused: allowed });
    }, options);
  },
);
it("keeps restrictive deal RLS in the canonical context-bearing invoker", async () => {
  await subject(async (tx) => {
    await tx.unsafe("RESET ROLE");
    await tx`insert into allocation_fixture_visibility values('deal',${D})`;
    await tx.unsafe("SET LOCAL ROLE authenticated");
    const [row] = await tx`with caller as materialized(select public.sales_access_context() ctx)
      select public.sales_record_access('deals',${D},'view') fresh,
        sales_private.record_access_ctx(caller.ctx,'deals',${D},'view') reused from caller`;
    expect(row).toEqual({ fresh: false, reused: false });
  });
});
it("Purchase project allocations allows authorized member", async () => {
  await subject(async (tx) => {
    const result = await save(tx);
    expect(result).toMatchObject({
      revision: 1,
      duplicate: false,
      remainingBasisPoints: 3000,
      canManage: true,
      needsReview: false,
    });
    expect(result.items[0]).toMatchObject({ project: { id: J }, basisPoints: 7000 });
  });
});
it("Purchase project allocations rejects missing permission", async () => {
  await subject(
    async (tx) => {
      await expect(tx.savepoint(() => save(tx))).rejects.toMatchObject({ code: "42501" });
    },
    { missing: MANAGE },
  );
});
it("Purchase project allocations rejects explicit deny", async () => {
  await subject(
    async (tx) => {
      await expect(tx.savepoint(() => save(tx))).rejects.toMatchObject({ code: "42501" });
    },
    { deny: MANAGE },
  );
});
it("Purchase project allocations rejects foreign workspace", async () => {
  await subject(
    async (tx) => {
      await expect(tx.savepoint(() => save(tx))).rejects.toMatchObject({ code: "42501" });
    },
    { foreign: true },
  );
});
it("Purchase project allocations rejects inactive member", async () => {
  await subject(
    async (tx) => {
      await expect(tx.savepoint(() => save(tx))).rejects.toMatchObject({ code: "42501" });
    },
    { inactive: true },
  );
});
it("Purchase allocation read allows authorized member", async () => {
  await subject(async (tx) => {
    await save(tx);
    expect(await context(tx)).toMatchObject({
      canViewAllocation: true,
      reason: "Explicit project allocation",
      history: [{ revision: 1 }],
    });
  });
});
it("Purchase allocation read omits economics with missing permission", async () => {
  await subject(async (tx) => {
    await save(tx);
    await tx.unsafe("RESET ROLE");
    await tx`delete from job_role_permission_overrides where permission_key=${VIEW}`;
    await tx.unsafe("SET LOCAL ROLE authenticated");
    const c = await context(tx);
    expect(c).toMatchObject({
      canViewAllocation: false,
      canManage: false,
      items: [{ project: { id: J }, deals: [] }],
    });
    for (const key of ["reason", "history", "createdAt", "actorName", "remainingBasisPoints"])
      expect(c).not.toHaveProperty(key);
    expect(c.items[0]).not.toHaveProperty("basisPoints");
    const [reverse] = await tx`select project_purchase_allocations(${J}) r`;
    expect(reverse.r.rows[0]).not.toHaveProperty("basisPoints");
  });
});
it("Purchase allocation read honors explicit deny", async () => {
  await subject(
    async (tx) => {
      expect(await context(tx)).toMatchObject({ canViewAllocation: false, canManage: false });
      await rejected(tx, () => save(tx), "42501");
    },
    { deny: VIEW },
  );
});
it("Purchase allocation read rejects foreign workspace", async () => {
  await subject(
    async (tx) => {
      await rejected(tx, () => context(tx), "42501");
    },
    { foreign: true },
  );
});
it("Purchase allocation read rejects inactive member", async () => {
  await subject(
    async (tx) => {
      await rejected(tx, () => context(tx), "42501");
    },
    { inactive: true },
  );
});
it("preserves canonical documents, origins, hours, payments and sales economics", async () => {
  await subject(async (tx) => {
    const snapshot = async () => {
      await tx.unsafe("RESET ROLE");
      const result =
        await tx`select jsonb_build_object('contracts',(select jsonb_agg(to_jsonb(c) order by id) from contracts c),'projects',(select jsonb_agg(to_jsonb(p) order by id) from projects p),'services',(select jsonb_agg(to_jsonb(s) order by id) from services s),'finance',(select jsonb_agg(to_jsonb(f)) from financial_entries f),'esign',(select jsonb_agg(to_jsonb(d)) from esign_documents d),'attachments',(select jsonb_agg(to_jsonb(a)) from contract_attachments a),'times',(select jsonb_agg(to_jsonb(t)) from project_time_entries t)) r`;
      await tx.unsafe("SET LOCAL ROLE authenticated");
      return result[0].r;
    };
    const before = await snapshot();
    const result = await save(tx, [...plan(6000), { projectId: K, basisPoints: null, deals: [] }]);
    expect(await snapshot()).toEqual(before);
    expect(JSON.stringify(result)).not.toMatch(
      /SUPPLIER_ONLY|CUSTOMER_ONLY|CUSTOMER_PRICE|26100|17000|unit_price|total_value|currency/,
    );
  });
});
it("supports partial plans, unallocated internal projects, explicit zero and versioned clearing", async () => {
  await subject(async (tx) => {
    let r = await save(tx, [...plan(0), { projectId: K, basisPoints: null, deals: [] }]);
    expect(r.remainingBasisPoints).toBe(10000);
    expect(r.items[1].basisPoints).toBeNull();
    r = await save(tx, [], 1);
    expect(r).toMatchObject({ revision: 2, items: [], remainingBasisPoints: 10000 });
    expect(r.history).toHaveLength(2);
    await tx.unsafe("RESET ROLE");
    await tx`update contracts set parent_contract_id=null where id=${C}`;
    await tx.unsafe("SET LOCAL ROLE authenticated");
    r = await save(tx, [{ projectId: K, basisPoints: 5000, deals: [] }], 2);
    expect(r.needsReview).toBe(false);
  });
});
it("requires valid exact percentages, unique targets, bounded shape and explicit audit reason", async () => {
  await subject(async (tx) => {
    for (const invalid of [
      [...plan(6000), { projectId: K, basisPoints: 4001, deals: [] }],
      plan(-1),
      plan(10001),
      plan(0.5),
      [...plan(), ...plan()],
      plan().map((x) => ({ ...x, amount: 17000 })),
      [{ projectId: J, basisPoints: null, deals: [{ dealId: D, basisPoints: 10000 }] }],
    ])
      await rejected(tx, () => save(tx, invalid), "22023");
    await rejected(tx, () => save(tx, plan(), 0, randomUUID(), "short"), "22023");
    await save(tx, plan(10000));
  });
});
it("allows child percentages only for actual linked sales within the selected project", async () => {
  await subject(async (tx) => {
    await tx`select contract_purchase_sale_set(${C},${T},true)`;
    const split = [
      {
        projectId: J,
        basisPoints: 7000,
        deals: [
          { dealId: D, basisPoints: 6000 },
          { dealId: E, basisPoints: 4000 },
        ],
      },
    ];
    const r = await save(tx, split);
    expect(r.items[0].deals.map((x: { basisPoints: number }) => x.basisPoints)).toEqual([
      6000, 4000,
    ]);
    await rejected(
      tx,
      () =>
        save(
          tx,
          [{ projectId: K, basisPoints: 10000, deals: [{ dealId: D, basisPoints: 10000 }] }],
          1,
        ),
      "23514",
    );
    await rejected(
      tx,
      () =>
        save(
          tx,
          [
            {
              projectId: J,
              basisPoints: 10000,
              deals: [
                { dealId: D, basisPoints: 6000 },
                { dealId: E, basisPoints: 5000 },
              ],
            },
          ],
          1,
        ),
      "22023",
    );
    await rejected(
      tx,
      () =>
        save(
          tx,
          [
            {
              projectId: J,
              basisPoints: 10000,
              deals: [
                { dealId: D, basisPoints: 5000 },
                { dealId: D, basisPoints: 5000 },
              ],
            },
          ],
          1,
        ),
      "22023",
    );
  });
});
it("redacts the entire current plan and refuses partial replacement for hidden targets", async () => {
  for (const kind of ["project", "deal"])
    await subject(async (tx) => {
      await save(tx, [
        { projectId: J, basisPoints: 10000, deals: [{ dealId: D, basisPoints: 10000 }] },
      ]);
      await tx.unsafe("RESET ROLE");
      await tx`insert into allocation_fixture_visibility values(${kind},${kind === "project" ? J : D})`;
      await tx.unsafe("SET LOCAL ROLE authenticated");
      const r = await context(tx);
      expect(r).toMatchObject({ redacted: true, canManage: false, items: [] });
      for (const key of ["reason", "history", "remainingBasisPoints"])
        expect(r).not.toHaveProperty(key);
      expect(JSON.stringify(r)).not.toContain(J);
      await rejected(tx, () => save(tx, [], 1), "42501");
      await rejected(tx, () => tx`select contract_purchase_allocation_projects(${C},'')`, "42501");
    });
});
it("rebuilds canonical access for each request after scope and deny changes", async () => {
  await subject(async (tx) => {
    const items = [{ projectId: J, basisPoints: 7000, deals: [{ dealId: D, basisPoints: 5000 }] }];
    expect(await save(tx, items)).toMatchObject({ revision: 1, redacted: false });
    await tx.unsafe("RESET ROLE");
    await tx`delete from job_role_permission_overrides where workspace_id=${W} and role_id=${R} and permission_key='techsales.deals.view.workspace'`;
    await tx`insert into job_role_permission_overrides(workspace_id,role_id,permission_key,effect) values(${W},${R},'techsales.deals.view.own','grant')`;
    await tx`update deals set owner_id=${O},assigned_to=null where id=${D}`;
    await tx.unsafe("SET LOCAL ROLE authenticated");
    expect(await context(tx)).toMatchObject({ redacted: true, items: [] });
    await tx.unsafe("RESET ROLE");
    await tx`insert into job_role_permission_overrides(workspace_id,role_id,permission_key,effect) values(${W},${R},'techsales.deals.view.workspace','grant')`;
    await tx.unsafe("SET LOCAL ROLE authenticated");
    expect(await context(tx)).toMatchObject({ redacted: false, revision: 1 });
    await tx.unsafe("RESET ROLE");
    await tx`update job_role_permission_overrides set effect='deny' where workspace_id=${W} and role_id=${R} and permission_key='techsales.deals.view.workspace'`;
    await tx.unsafe("SET LOCAL ROLE authenticated");
    expect(await context(tx)).toMatchObject({ redacted: true, items: [] });
    await expect(save(tx, items, 1)).rejects.toThrow(/indisponíveis|sem acesso|permissão/i);
  });
});
it("never revives source visibility or bypasses actual restrictive UPDATE policy", async () => {
  for (const kind of ["contract", "contract_update"])
    await subject(async (tx) => {
      await tx.unsafe("RESET ROLE");
      await tx`insert into allocation_fixture_visibility values(${kind},${C})`;
      await tx.unsafe("SET LOCAL ROLE authenticated");
      await rejected(tx, () => save(tx), "42501");
      await rejected(tx, () => tx`select contract_purchase_sale_set(${C},${T},true)`, "42501");
    });
});
it("marks actual graph changes for review without reinterpreting stored allocation", async () => {
  for (const change of [
    "deal-company",
    "deal-issuer",
    "sale-company",
    "service-contract",
    "project-contract",
  ])
    await subject(async (tx) => {
      await save(tx, [
        { projectId: J, basisPoints: 7000, deals: [{ dealId: D, basisPoints: 10000 }] },
      ]);
      await tx.unsafe("RESET ROLE");
      if (change === "deal-company") await tx`update deals set company_id=${V} where id=${D}`;
      if (change === "deal-issuer") await tx`update deals set legal_entity_id=${M} where id=${D}`;
      if (change === "sale-company")
        await tx`update contracts set counterparty_company_id=${V} where id=${S}`;
      if (change === "service-contract")
        await tx`update services set contract_id=${T} where id=${SERVICE}`;
      if (change === "project-contract")
        await tx`update projects set contract_id=${T} where id=${J}`;
      await tx.unsafe("SET LOCAL ROLE authenticated");
      expect(await context(tx)).toMatchObject({
        needsReview: true,
        revision: 1,
        items: [{ basisPoints: 7000 }],
      });
    });
});
it("requires compatible WK issuer and currency without equating supplier with customer", async () => {
  await subject(async (tx) => {
    expect((await save(tx)).needsReview).toBe(false);
  });
  for (const change of ["currency", "issuer"])
    await subject(async (tx) => {
      await tx.unsafe("RESET ROLE");
      if (change === "currency") await tx`update contracts set currency='USD' where id=${T}`;
      else await tx`update contracts set legal_entity_id=${M} where id=${T}`;
      await tx.unsafe("SET LOCAL ROLE authenticated");
      await rejected(tx, () => tx`select contract_purchase_sale_set(${C},${T},true)`, "23514");
      await rejected(
        tx,
        () =>
          tx`insert into contract_purchase_sales(workspace_id,purchase_contract_id,sale_contract_id) values(${W},${C},${T})`,
        "23514",
      );
    });
});
it("preserves legacy link authority while enforcing current child references on RPC and raw API", async () => {
  await subject(
    async (tx) => {
      await tx`select contract_purchase_sale_set(${C},${T},true)`;
      expect(
        (await tx`select purchase_sale_link_candidates(${C},'Aditivo',null) r`)[0].r[0].id,
      ).toBe(T);
    },
    { missing: MANAGE },
  );
  await subject(async (tx) => {
    await tx`select contract_purchase_sale_set(${C},${T},true)`;
    await save(tx, [
      { projectId: J, basisPoints: 10000, deals: [{ dealId: E, basisPoints: 10000 }] },
    ]);
    await rejected(tx, () => tx`select contract_purchase_sale_set(${C},${T},false)`, "23514");
    await rejected(
      tx,
      () =>
        tx`delete from contract_purchase_sales where purchase_contract_id=${C} and sale_contract_id=${T}`,
      "23514",
    );
    await save(tx, [], 1);
    await tx`select contract_purchase_sale_set(${C},${T},false)`;
    expect(
      await tx`select * from contract_purchase_sales where purchase_contract_id=${C}`,
    ).toHaveLength(0);
  });
});
it("guards raw API hidden parent deletes, hidden link IDs and audit reassignment", async () => {
  await subject(async (tx) => {
    await tx`select contract_purchase_sale_set(${C},${T},true)`;
    await rejected(
      tx,
      () => tx`update contract_purchase_sales set created_by=${O} where purchase_contract_id=${C}`,
      "42501",
    );
    await tx.unsafe("RESET ROLE");
    await tx`insert into allocation_fixture_visibility values('contract',${C})`;
    await tx.unsafe("SET LOCAL ROLE authenticated");
    expect(await tx`select * from contract_purchase_sales`).toHaveLength(0);
    // DELETE without SELECT RETURNING still must run the guard with the hidden parent.
    await rejected(tx, () => tx`delete from contract_purchase_sales`, "42501");
  });
});
it("permits canonical FK cascades only after actual physical parent deletion", async () => {
  await subject(async (tx) => {
    await tx`select contract_purchase_sale_set(${C},${T},true)`;
    await tx.unsafe("RESET ROLE");
    await tx`delete from contracts where id=${T}`;
    expect(await tx`select * from contract_purchase_sales`).toHaveLength(0);
    await tx.unsafe("SET LOCAL ROLE authenticated");
  });
});
it("enforces immutable revision history, exact operation idempotency and optimistic concurrency", async () => {
  await subject(async (tx) => {
    const operation = randomUUID();
    await save(tx, plan(), 0, operation);
    expect(await save(tx, plan(), 0, operation)).toMatchObject({ revision: 1, duplicate: true });
    await rejected(tx, () => save(tx, plan(8000), 0, operation), "23514");
    await rejected(tx, () => save(tx, plan(8000), 0), "40001");
    await save(tx, plan(8000), 1);
    expect(await save(tx, plan(), 0, operation)).toMatchObject({
      revision: 2,
      duplicate: true,
      operationRevision: 1,
    });
    await tx.unsafe("RESET ROLE");
    expect(
      (
        await tx`select count(*)::int n from purchase_allocations_private.revisions where purchase_id=${C}`
      )[0].n,
    ).toBe(2);
    await rejected(
      tx,
      () =>
        tx`update purchase_allocations_private.revisions set reason='Mutated history' where purchase_id=${C}`,
      "42501",
    );
    await tx.unsafe("SET LOCAL ROLE authenticated");
  });
});
it("keeps schema, tables and private helpers inaccessible to API roles and owner helpers executable", async () => {
  const [r] =
    await db`select has_schema_privilege('authenticated','purchase_allocations_private','USAGE') schema_auth,has_schema_privilege('anon','purchase_allocations_private','USAGE') schema_anon,has_schema_privilege('service_role','purchase_allocations_private','USAGE') schema_service,has_table_privilege('authenticated','purchase_allocations_private.revisions','SELECT') raw,has_function_privilege('techerp_api_subject','purchase_allocations_private.visible_contract(uuid)','EXECUTE') owner_execute,(select rolbypassrls from pg_roles where rolname='techerp_api_subject') bypass,(select rolcanlogin from pg_roles where rolname='techerp_api_subject') login,has_schema_privilege('techerp_api_subject','purchase_allocations_private','CREATE') can_create`;
  expect(r).toEqual({
    schema_auth: false,
    schema_anon: false,
    schema_service: false,
    raw: false,
    owner_execute: true,
    bypass: false,
    login: false,
    can_create: false,
  });
  await subject(async (tx) => {
    await rejected(tx, () => tx`select * from purchase_allocations_private.revisions`, "42501");
    await rejected(
      tx,
      () => tx`select purchase_allocations_private.allocation_context(${C},null,null)`,
      "42501",
    );
    await tx.unsafe("RESET ROLE");
    await tx.unsafe("SET LOCAL ROLE allocation_fixture_executor");
    expect((await tx`select purchase_allocations_private.visible_contract(${C}) r`)[0].r).toBe(
      true,
    );
    await tx`insert into allocation_fixture_visibility values('contract',${C})`;
    expect((await tx`select purchase_allocations_private.visible_contract(${C}) r`)[0].r).toBe(
      false,
    );
  });
});
it("uses parameterized searches with actual target RLS and no economic projections", async () => {
  await subject(async (tx) => {
    expect(
      (await tx`select contract_purchase_allocation_projects(${C},'Projeto') r`)[0].r,
    ).toHaveLength(2);
    expect(
      (await tx`select contract_purchase_allocation_projects(${C},'%_\" OR true') r`)[0].r,
    ).toHaveLength(0);
    expect(
      (await tx`select contract_purchase_allocation_deals(${C},${J},'') r`)[0].r.map(
        (x: { id: string }) => x.id,
      ),
    ).toEqual([D]);
    await tx.unsafe("RESET ROLE");
    await tx`insert into allocation_fixture_visibility values('contract',${T})`;
    await tx.unsafe("SET LOCAL ROLE authenticated");
    expect((await tx`select purchase_sale_link_candidates(${C},'',${T}) r`)[0].r).toHaveLength(0);
  });
});
it("returns project unavailable rather than false zero without contract read authority", async () => {
  await subject(
    async (tx) => {
      const [r] = await tx`select project_purchase_allocations(${J}) r`;
      expect(r.r).toEqual({ available: false, rows: [], hasMore: false });
    },
    { missing: "techcontracts.contracts.view.workspace" },
  );
});
it("does not expose historical metadata when a historical target became hidden", async () => {
  await subject(async (tx) => {
    await save(tx, [{ projectId: K, basisPoints: 10000, deals: [] }]);
    await save(tx, plan(), 1);
    await tx.unsafe("RESET ROLE");
    await tx`insert into allocation_fixture_visibility values('project',${K})`;
    await tx.unsafe("SET LOCAL ROLE authenticated");
    expect(await context(tx)).toMatchObject({
      redacted: false,
      canManage: true,
      history: [],
      historyRedacted: true,
    });
  });
});
it("bounds project candidate latency on one thousand visible records without dropping matches", async () => {
  await subject(async (tx) => {
    await tx.unsafe("RESET ROLE");
    await tx`insert into projects(id,workspace_id,owner_id,name,status) select extensions.gen_random_uuid(),${W},${U},'Scale '||lpad(i::text,4,'0'),'active' from generate_series(1,1000)i`;
    await tx.unsafe("SET LOCAL ROLE authenticated");
    const start = performance.now();
    const [r] = await tx`select contract_purchase_allocation_projects(${C},'Scale 1000') r`;
    expect(r.r.map((x: { label: string }) => x.label)).toEqual(["Scale 1000"]);
    expect(performance.now() - start).toBeLessThan(5000);
  });
}, 15000);
it("serializes two real connections so one expected revision wins and a stale writer fails", async () => {
  const a = postgres(clientOptions),
    b = postgres(clientOptions);
  let release!: () => void, locked!: () => void;
  const lockedSignal = new Promise<void>((resolve) => {
      locked = resolve;
    }),
    releaseSignal = new Promise<void>((resolve) => {
      release = resolve;
    });
  try {
    await db.begin(async (tx) => {
      for (const key of keys)
        await tx`insert into job_role_permission_overrides(workspace_id,role_id,permission_key,effect) values(${W},${R},${key},'grant')`;
    });
    const login = async (tx: postgres.TransactionSql) => {
      await tx`select set_config('request.jwt.claims',${JSON.stringify({ sub: U, role: "authenticated" })},true)`;
      await tx.unsafe("SET LOCAL ROLE authenticated");
    };
    const one = a.begin(async (tx) => {
      await login(tx);
      const r = await save(tx);
      locked();
      await releaseSignal;
      return r;
    });
    await Promise.race([lockedSignal, one.then(() => undefined)]);
    let pid = 0;
    const two = b.begin(async (tx) => {
      await login(tx);
      pid = (await tx`select pg_backend_pid() pid`)[0].pid;
      return save(tx, plan(8000));
    });
    // Attach rejection before observing the lock to avoid an unhandled error.
    const settled = two.then(
      (value) => ({ value, error: null }),
      (error) => ({ value: null, error }),
    );
    let observed = false;
    for (let i = 0; i < 100; i++) {
      if (pid) {
        const [r] = await db`select cardinality(pg_blocking_pids(${pid}))>0 waiting`;
        if (r.waiting) {
          observed = true;
          break;
        }
      }
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    expect(observed).toBe(true);
    release();
    expect(await one).toMatchObject({ revision: 1 });
    expect((await settled).error).toMatchObject({ code: "40001" });
  } finally {
    release?.();
    await Promise.all([a.end(), b.end()]);
    await db`delete from purchase_allocations_private.heads where purchase_id=${C}`;
    // Cleanup uses TRUNCATE rather than mutating immutable history, only in this disposable cluster.
    await db.unsafe(
      "TRUNCATE purchase_allocations_private.heads,purchase_allocations_private.revisions",
    );
    await db`delete from job_role_permission_overrides where role_id=${R}`;
  }
}, 15000);

it("keeps own-scope sources and projects within their real responsible while read-only mode never writes", async () => {
  await subject(
    async (tx) => {
      await rejected(tx, () => save(tx), "42501");
    },
    { readOnly: true },
  );
  await subject(async (tx) => {
    await tx.unsafe("RESET ROLE");
    await tx`delete from job_role_permission_overrides where permission_key='techprojects.projects.view.workspace'`;
    await tx`insert into job_role_permission_overrides(workspace_id,role_id,permission_key,effect) values(${W},${R},'techprojects.projects.view.own','grant')`;
    await tx`update projects set assigned_to=${O} where id=${K}`;
    await tx.unsafe("SET LOCAL ROLE authenticated");
    expect(
      (await tx`select contract_purchase_allocation_projects(${C},'') r`)[0].r.map(
        (x: { id: string }) => x.id,
      ),
    ).toEqual([J]);
    await rejected(tx, () => save(tx, [{ projectId: K, basisPoints: 10000, deals: [] }]), "42501");
    await save(tx);
  });
});

it.each(["dense", "unique"] as const)(
  "measures maximum bounded plan %s and history under the application statement budget",
  async (scenario) => {
    await subject(async (tx) => {
      await tx.unsafe("RESET ROLE");
      const projects = Array.from({ length: 50 }, () => randomUUID());
      const deals = [
        D,
        ...Array.from({ length: scenario === "dense" ? 3 : 199 }, () => randomUUID()),
      ];
      const seed = deals
        .slice(1)
        .map((deal, index) => ({ deal, sale: randomUUID(), name: "Scale " + index }));
      await tx`insert into deals(id,workspace_id,owner_id,name,company_id,legal_entity_id) select (x.value->>'deal')::uuid,${W},${U},x.value->>'name',${CUSTOMER},${L} from jsonb_array_elements(${tx.json(seed)}::jsonb)x`;
      await tx`insert into contracts(id,workspace_id,owner_id,role,legal_entity_id,counterparty_company_id,currency,number,title,deal_id) select (x.value->>'sale')::uuid,${W},${U},'provider',${L},${CUSTOMER},'BRL',x.value->>'name','Synthetic scale sale',(x.value->>'deal')::uuid from jsonb_array_elements(${tx.json(seed)}::jsonb)x`;
      // Exercise one real legacy link RPC, then seed only valid disposable baseline
      // links as fixture owner. All FK/uniques remain enabled; the guard is restored
      // before any measured public operation or authorization assertion.
      await tx`select contract_purchase_sale_set(${C},${seed[0].sale},true)`;
      await tx.unsafe(
        "ALTER TABLE contract_purchase_sales DISABLE TRIGGER purchase_sales_integrity_guard",
      );
      try {
        await tx`insert into contract_purchase_sales(workspace_id,purchase_contract_id,sale_contract_id,created_by) select ${W},${C},(x.value->>'sale')::uuid,${U} from jsonb_array_elements(${tx.json(seed.slice(1))}::jsonb)x`;
      } finally {
        await tx.unsafe(
          "ALTER TABLE contract_purchase_sales ENABLE TRIGGER purchase_sales_integrity_guard",
        );
      }
      expect(
        (
          await tx`select tgenabled from pg_trigger where tgrelid='contract_purchase_sales'::regclass and tgname='purchase_sales_integrity_guard'`
        )[0].tgenabled,
      ).toBe("O");
      const items = projects.map((projectId, index) => ({
        projectId,
        basisPoints: 200,
        deals: (scenario === "dense" ? deals : deals.slice(index * 4, index * 4 + 4)).map(
          (dealId) => ({ dealId, basisPoints: 2500 }),
        ),
      }));
      for (const item of items) {
        await tx`insert into projects(id,workspace_id,owner_id,name,status,contract_id,deal_id,company_id) values(${item.projectId},${W},${U},'Synthetic scale project','active',${S},${D},${CUSTOMER})`;
        await tx`insert into project_deal_links(workspace_id,project_id,deal_id,delivery_group_key) select ${W},${item.projectId},id,${"pg-" + item.projectId} from deals where id=any(${item.deals.map((d) => d.dealId)}::uuid[])`;
      }
      await tx.unsafe("SET LOCAL ROLE authenticated");
      await tx`select set_config('statement_timeout','8000',true)`;
      const measurements: { phase: string; milliseconds: number }[] = [];
      for (let revision = 0; revision < 1; revision++) {
        const start = performance.now();
        try {
          expect(await save(tx, items, revision)).toMatchObject({
            revision: revision + 1,
            remainingBasisPoints: 0,
          });
        } finally {
          measurements.push({
            phase: "save-" + (revision + 1),
            milliseconds: Math.round(performance.now() - start),
          });
          console.info("P14 maximum plan measurements", JSON.stringify(measurements));
        }
      }
      // Extend only the disposable immutable sidecar fixture to the full history
      // page. The first revision above passed the real public save path.
      await tx.unsafe("RESET ROLE");
      await tx`insert into purchase_allocations_private.revisions(workspace_id,purchase_id,revision,actor_id,request_id,request_fingerprint,reason,items,graph_stamp)
      select workspace_id,purchase_id,n,actor_id,gen_random_uuid(),request_fingerprint,'Synthetic history scale revision',items,graph_stamp
      from purchase_allocations_private.revisions cross join generate_series(2,20)n where purchase_id=${C} and revision=1`;
      await tx`update purchase_allocations_private.heads set revision_id=(select id from purchase_allocations_private.revisions where purchase_id=${C} and revision=20) where purchase_id=${C}`;
      await tx.unsafe("SET LOCAL ROLE authenticated");
      const historyStart = performance.now();
      const full = await context(tx);
      expect(full).toMatchObject({ revision: 20, historyHasMore: false });
      expect(full.history).toHaveLength(20);
      measurements.push({
        phase: "context-20-revisions",
        milliseconds: Math.round(performance.now() - historyStart),
      });
      const save21Start = performance.now();
      const request21 = randomUUID();
      expect(await save(tx, items, 20, request21)).toMatchObject({
        revision: 21,
        historyHasMore: true,
      });
      measurements.push({
        phase: "save-21",
        milliseconds: Math.round(performance.now() - save21Start),
      });
      const replayStart = performance.now();
      expect(await save(tx, items, 20, request21)).toMatchObject({ revision: 21, duplicate: true });
      measurements.push({
        phase: "replay-21",
        milliseconds: Math.round(performance.now() - replayStart),
      });
      console.info("P14 maximum plan measurements", JSON.stringify(measurements));
      // Optional local QA artifact; CI never reads a configured database URL.
      const metricsPath = process.env.TECHERP_ALLOCATION_METRICS_PATH;
      if (metricsPath)
        writeFileSync(
          metricsPath + "-" + scenario + ".json",
          JSON.stringify(
            {
              scenario,
              relations: 200,
              uniqueDeals: deals.length,
              historyRevisions: 20,
              statementBudgetMs: 8000,
              measurements,
            },
            null,
            2,
          ),
        );
    });
  },
  60000,
);

it("validates every child relation under restrictive RLS even when a shared deal is visible in another project", async () => {
  await subject(async (tx) => {
    await tx`select contract_purchase_sale_set(${C},${T},true)`;
    await tx.unsafe("RESET ROLE");
    const link = randomUUID();
    await tx`insert into project_deal_links(id,workspace_id,project_id,deal_id,delivery_group_key) values(${link},${W},${K},${E},'other-delivery-group')`;
    await tx`insert into allocation_fixture_visibility values('project_link',${link})`;
    await tx.unsafe("SET LOCAL ROLE authenticated");
    await rejected(
      tx,
      () =>
        save(tx, [
          { projectId: J, basisPoints: 5000, deals: [{ dealId: E, basisPoints: 10000 }] },
          { projectId: K, basisPoints: 5000, deals: [{ dealId: E, basisPoints: 10000 }] },
        ]),
      "23514",
    );
    expect(
      await save(tx, [
        { projectId: J, basisPoints: 10000, deals: [{ dealId: E, basisPoints: 10000 }] },
      ]),
    ).toMatchObject({ needsReview: false });
    await tx.unsafe("RESET ROLE");
    await tx`insert into allocation_fixture_visibility(kind,id) select 'project_link',id from project_deal_links where project_id=${J} and deal_id=${E}`;
    await tx.unsafe("SET LOCAL ROLE authenticated");
    expect(await context(tx)).toMatchObject({ needsReview: true, revision: 1 });
  });
});

// FK order may cascade workspace links before the contract cascade has run.
it("permits a real workspace FK cascade without mistaking a merely hidden parent for deletion", async () => {
  await subject(async (tx) => {
    await tx`select contract_purchase_sale_set(${C},${T},true)`;
    await tx.unsafe("RESET ROLE");
    await tx`delete from workspaces where id=${W}`;
    expect(await tx`select * from contract_purchase_sales`).toHaveLength(0);
    expect(await tx`select id from contracts where id=${C}`).toHaveLength(1);
    await tx.unsafe("SET LOCAL ROLE authenticated");
  });
});

it("rejects relation201 before source or destination RLS and never truncates zero-percent links", async () => {
  await subject(
    async (tx) => {
      const items = Array.from({ length: 5 }, (_, index) => ({
        projectId: randomUUID(),
        basisPoints: 0,
        deals: Array.from({ length: index < 4 ? 50 : 1 }, () => ({
          dealId: randomUUID(),
          basisPoints: 0,
        })),
      }));
      await expect(tx.savepoint(() => save(tx, items))).rejects.toMatchObject({ code: "22023" });
    },
    { missing: VIEW },
  );
});

it("bounds the history page before authorizing20 disjoint sets of50 projects and preserves every revision", async () => {
  await subject(async (tx) => {
    await tx.unsafe("RESET ROLE");
    const revisions = Array.from({ length: 20 }, (_, index) => ({
      revision: index + 1,
      items: Array.from({ length: 50 }, () => ({
        projectId: randomUUID(),
        basisPoints: 200,
        deals: [],
      })),
    }));
    const projects = revisions.flatMap((r) => r.items.map((i) => ({ id: i.projectId })));
    await tx`insert into projects(id,workspace_id,owner_id,name,status) select (x.value->>'id')::uuid,${W},${U},'Historical scope project','active' from jsonb_array_elements(${tx.json(projects)}::jsonb)x`;
    await tx.unsafe("SET LOCAL ROLE authenticated");
    await save(tx, revisions[0].items);
    await tx.unsafe("RESET ROLE");
    // Retained revisions are owner-only snapshots. Keep an opaque historical
    // stamp for old pages; only the current plan needs a fresh graph stamp.
    // Rebuilding all historical graphs tests fixture setup, not bounded reads.
    await tx`insert into purchase_allocations_private.revisions(workspace_id,purchase_id,revision,actor_id,request_id,request_fingerprint,reason,items,graph_stamp)
   select base.workspace_id,base.purchase_id,(x.value->>'revision')::int,base.actor_id,gen_random_uuid(),base.request_fingerprint,'Historical page scope fixture',x.value->'items',case when (x.value->>'revision')::int=20 then purchase_allocations_private.graph_stamp(c,x.value->'items') else base.graph_stamp end
   from purchase_allocations_private.revisions base join contracts c on c.id=base.purchase_id cross join jsonb_array_elements(${tx.json(revisions.slice(1))}::jsonb)x where base.purchase_id=${C} and base.revision=1`;
    await tx`update purchase_allocations_private.heads set revision_id=(select id from purchase_allocations_private.revisions where purchase_id=${C} and revision=20) where purchase_id=${C}`;
    // These old targets must not be authorized or exposed when the page budget
    // stops at the current revision. The full private ledger remains untouched.
    const old = revisions.slice(0, 19).flatMap((r) => r.items.map((i) => ({ id: i.projectId })));
    await tx`insert into allocation_fixture_visibility(kind,id) select 'project',(x.value->>'id')::uuid from jsonb_array_elements(${tx.json(old)}::jsonb)x`;
    await tx.unsafe("SET LOCAL ROLE authenticated");
    await tx`select set_config('statement_timeout','8000',true)`;
    const r = await context(tx);
    expect(r).toMatchObject({
      revision: 20,
      canManage: true,
      redacted: false,
      historyHasMore: true,
      historyRedacted: false,
      needsReview: false,
    });
    expect(r.items).toHaveLength(50);
    expect(r.history).toHaveLength(1);
    expect(r.history[0].revision).toBe(20);
    await tx.unsafe("RESET ROLE");
    expect(
      (
        await tx`select count(*)::int retained_revisions,sum(jsonb_array_length(items))::int retained_items from purchase_allocations_private.revisions where purchase_id=${C}`
      )[0],
    ).toEqual({ retained_revisions: 20, retained_items: 1000 });
    await tx.unsafe("SET LOCAL ROLE authenticated");
  });
}, 15000);

it("bounds historical distinct deals before authorizing expired destinations without redacting the valid current plan", async () => {
  await subject(async (tx) => {
    const current = [
      { projectId: J, basisPoints: 10000, deals: [{ dealId: D, basisPoints: 10000 }] },
    ];
    await save(tx, current);
    await tx.unsafe("RESET ROLE");
    // A retained historical snapshot may reference destinations removed since its
    // creation. Only this disposable ledger fixture is seeded as owner.
    const historical = [
      {
        projectId: J,
        basisPoints: 10000,
        deals: Array.from({ length: 200 }, () => ({ dealId: randomUUID(), basisPoints: 50 })),
      },
    ];
    await tx`insert into purchase_allocations_private.revisions(workspace_id,purchase_id,revision,actor_id,request_id,request_fingerprint,reason,items,graph_stamp)
    select workspace_id,purchase_id,2,actor_id,gen_random_uuid(),request_fingerprint,'Historical deleted targets fixture',${tx.json(historical)}::jsonb,repeat('a',64) from purchase_allocations_private.revisions where purchase_id=${C} and revision=1`;
    await tx`insert into purchase_allocations_private.revisions(workspace_id,purchase_id,revision,actor_id,request_id,request_fingerprint,reason,items,graph_stamp)
    select workspace_id,purchase_id,3,actor_id,gen_random_uuid(),request_fingerprint,'Current visible targets fixture',items,graph_stamp from purchase_allocations_private.revisions where purchase_id=${C} and revision=1`;
    await tx`update purchase_allocations_private.heads set revision_id=(select id from purchase_allocations_private.revisions where purchase_id=${C} and revision=3) where purchase_id=${C}`;
    await tx.unsafe("SET LOCAL ROLE authenticated");
    const r = await context(tx);
    expect(r).toMatchObject({
      revision: 3,
      canManage: true,
      redacted: false,
      historyHasMore: true,
      historyRedacted: false,
      needsReview: false,
    });
    expect(r.history.map((h: { revision: number }) => h.revision)).toEqual([3]);
    await tx.unsafe("RESET ROLE");
    expect(
      (
        await tx`select count(*)::int n from purchase_allocations_private.revisions where purchase_id=${C}`
      )[0].n,
    ).toBe(3);
    await tx.unsafe("SET LOCAL ROLE authenticated");
  });
});
