import postgres from "postgres";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { disposablePostgresStorageArgs } from "./disposable-postgres-storage";

// Fresh local clusters only: no configured database URL, project credentials or
// production connections. SQL claims exercise PostgreSQL roles/RLS, not GoTrue.
const pgBin = "/Applications/Postgres.app/Contents/Versions/16/bin/";
const native = process.platform === "darwin" && existsSync(pgBin + "initdb");
const image = "postgres@sha256:266d3c257594e195b309ae9d1805e54c788f1d7b375f56bf6c367aac6c917e7b";
const container = "techerp-quote-issuer-" + randomUUID();
export const W = "aaaaaaaa-0000-4000-8000-00000000000a";
export const B = "aaaaaaaa-0000-4000-8000-00000000000b";
export const U = "10000000-0000-4000-8000-000000000002";
const O = "10000000-0000-4000-8000-000000000001";
export const R = "30000000-0000-4000-8000-0000000000a8";
const S = "40000000-0000-4000-8000-000000000001";
export const E = "60000000-0000-4000-8000-000000000001";
export const E2 = "60000000-0000-4000-8000-000000000002";
export const INACTIVE = "60000000-0000-4000-8000-000000000003";
export const FOREIGN = "60000000-0000-4000-8000-000000000004";
export const D = "70000000-0000-4000-8000-000000000001";
export const Q = "50000000-0000-4000-8000-000000000001";
export const ACCEPTED = "50000000-0000-4000-8000-000000000002";
const keys = ["view", "create", "update"].map(
  (action) => "techsales.quotes." + action + ".workspace",
);
export const migration = "drizzle/migrations/0523_quote_legal_entity_write_permissions.sql";
let temporary = "";
let endpoint = "";
let started = false;
export let db: ReturnType<typeof postgres>;

const docker = (...args: string[]) =>
  execFileSync("docker", ["--host", endpoint, ...args], {
    encoding: "utf8",
    timeout: 90000,
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();

export function sourceFunction(file: string, name: string) {
  const source = readFileSync(
    file.includes("/") ? file : "drizzle/migrations/" + file + ".sql",
    "utf8",
  );
  const qualified = name.includes(".") ? name : "public." + name;
  // Some immutable migrations replace a function more than once. Use their
  // final definition, including the accepted-quote CNPJ lock from 0470.
  const start = Math.max(
    source.lastIndexOf("CREATE OR REPLACE FUNCTION " + qualified + "("),
    source.lastIndexOf("CREATE FUNCTION " + qualified + "("),
  );
  if (start < 0) throw Error("Missing production function: " + qualified);
  const tail = source.slice(start);
  const opening = /\bAS\s+(\$[a-z_]*\$)/i.exec(tail);
  if (!opening) throw Error("Missing function body: " + qualified);
  const end = tail.indexOf(opening[1], opening.index + opening[0].length);
  if (end < 0) throw Error("Incomplete function: " + qualified);
  return tail.slice(0, end + opening[1].length) + ";";
}

export async function setupQuoteIssuerFixture() {
  temporary = mkdtempSync(join(tmpdir(), "quote-acl-"));
  if (native) {
    execFileSync(
      pgBin + "initdb",
      [
        "-D",
        join(temporary, "data"),
        "-U",
        "fixture_admin",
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
    started = true;
    db = postgres({
      host: temporary,
      database: "postgres",
      username: "fixture_admin",
      max: 1,
      onnotice: () => {},
    });
  } else {
    endpoint = execFileSync(
      "docker",
      ["context", "inspect", "--format", "{{.Endpoints.docker.Host}}"],
      { encoding: "utf8", timeout: 10000 },
    ).trim();
    if (!endpoint.startsWith("unix://")) throw Error("Only a local Unix Docker socket is allowed.");
    const password = randomUUID() + randomUUID();
    const envFile = join(temporary, "postgres.env");
    writeFileSync(
      envFile,
      "POSTGRES_USER=fixture_admin\nPOSTGRES_DB=postgres\nPOSTGRES_PASSWORD=" + password + "\n",
      { mode: 0o600 },
    );
    docker(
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
    const mapped = docker("port", container, "5432/tcp");
    if (!/^127\.0\.0\.1:\d+$/.test(mapped)) throw Error("Unexpected disposable DB binding");
    db = postgres({
      host: "127.0.0.1",
      port: Number(mapped.split(":")[1]),
      database: "postgres",
      username: "fixture_admin",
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
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
  if (!ready) throw Error("Disposable PostgreSQL did not become ready");
  await db.unsafe(readFileSync("tests/fixtures/permission-postgres-ci.sql", "utf8"));
  await db.unsafe(`
    -- Managed production owner: privileged RLS bypass, never a superuser.
    CREATE ROLE postgres NOLOGIN NOSUPERUSER BYPASSRLS;
    GRANT USAGE ON SCHEMA auth TO postgres;
    CREATE TABLE legal_entities(id uuid PRIMARY KEY,workspace_id uuid,name text,cnpj text,active boolean,is_default boolean DEFAULT false);
    ALTER TABLE deals ADD COLUMN legal_entity_id uuid;
    CREATE TABLE proposals(id uuid PRIMARY KEY,legal_entity_id uuid);
    CREATE TABLE quote_templates(id uuid PRIMARY KEY,workspace_id uuid);
    CREATE TABLE quotes(
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),workspace_id uuid,owner_id uuid,assigned_to uuid,
      deal_id uuid,contact_id uuid,company_id uuid,template_id uuid,number text,title text,
      status text DEFAULT 'draft',valid_until date,currency text DEFAULT 'BRL',
      subtotal numeric,discount_total numeric,tax_total numeric,total numeric,notes text,terms text,
      view_count integer,sent_at timestamptz,accepted_at timestamptz,declined_at timestamptz,
      signature_name text,created_at timestamptz DEFAULT now(),updated_at timestamptz DEFAULT now(),
      payment_link_url text,payment_session_id text,paid_at timestamptz,service_line text,
      public_token text DEFAULT 'private-token-fixture',legal_entity_id uuid REFERENCES legal_entities(id),payment_terms jsonb
    );
    -- Unused row types needed by the current structural trigger's real technical
    -- helper. The activities-only branch is never exercised or replaced here.
    CREATE TABLE deal_technical_scope_tasks(activity_id uuid,request_id uuid,workspace_id uuid);
    CREATE TABLE deal_technical_scope_requests(id uuid,workspace_id uuid);
    ALTER TABLE quotes ENABLE ROW LEVEL SECURITY;
  `);
  for (const [file, name] of [
    ["0031_workspace_members_status_inactive", "is_workspace_member"],
    ["0120_activities_team_scope_active_membership", "my_team_member_pairs"],
    ["0046_view_as_role_only_readonly", "is_read_only_view"],
    ["0249_permission_introspection_boundary", "techerp_api.effective_permissions_unchecked"],
    ["0249_permission_introspection_boundary", "permission_metadata_access"],
    ["0249_permission_introspection_boundary", "user_effective_permissions"],
    ["0216_work_core_prepare", "work_access_context"],
    ["0222_order4_sales_prepare", "sales_access_context"],
    ["0222_order4_sales_prepare", "sales_context_access"],
    ["0222_order4_sales_prepare", "sales_record_context_access"],
    ["0222_order4_sales_prepare", "sales_record_access"],
    ["0316_cnpj_operational_linkage_and_summary", "record_legal_entity_guard"],
    ["0470_legal_entity_merge_and_edit_everywhere", "sales_quote_process_guard"],
    ["0494_technical_scope_followups", "deal_technical_scope_task_authority"],
    ["0494_technical_scope_followups", "sales_row_guard"],
  ])
    await db.unsafe(sourceFunction(file, name));
  const sales = readFileSync("drizzle/migrations/0223_order4_sales_activate.sql", "utf8");
  const policies = sales
    .split("\n")
    .filter(
      (line) => line.startsWith("CREATE POLICY sales_") && line.includes('ON public."quotes" '),
    );
  const acls = sales
    .split("\n")
    .filter(
      (line) => /^(GRANT|REVOKE) /.test(line) && /ON (TABLE )?public\."?quotes"? /.test(line),
    );
  if (policies.length !== 4 || acls.length < 9)
    throw Error("Incomplete production quote policies/ACLs");
  await db.unsafe([...policies, ...acls].join("\n"));
  await db.unsafe(readFileSync("drizzle/migrations/0331_proposal_legal_entity_choice.sql", "utf8"));
  await db.unsafe(
    readFileSync("drizzle/migrations/0326_grant_payment_terms_columns.sql", "utf8").split("\n")[0],
  );
  const structure = sales
    .split("\n")
    .find(
      (line) =>
        line.startsWith("CREATE TRIGGER zzzz_sales_structure ") &&
        line.includes('ON public."quotes" '),
    );
  if (!structure) throw Error("Missing production quote structure trigger");
  await db.unsafe(structure);
  await db.unsafe(`
    CREATE TRIGGER cnpj_active_legal_entity_id BEFORE INSERT OR UPDATE OF legal_entity_id,workspace_id ON quotes FOR EACH ROW EXECUTE FUNCTION record_legal_entity_guard('legal_entity_id');
    CREATE TRIGGER zzzz_sales_quote BEFORE INSERT OR UPDATE ON quotes FOR EACH ROW EXECUTE FUNCTION sales_quote_process_guard();
    REVOKE ALL ON FUNCTION public.record_legal_entity_guard(),public.sales_quote_process_guard(),public.sales_row_guard(),public.deal_technical_scope_task_authority(jsonb,jsonb,text),public.sales_record_context_access(jsonb,text,uuid,text,integer),public.permission_metadata_access(uuid,uuid),techerp_api.effective_permissions_unchecked(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
    REVOKE ALL ON sales_resource_catalog FROM PUBLIC,anon,authenticated;
    INSERT INTO sales_resource_catalog VALUES('quotes','techsales.quotes',ARRAY['assigned_to','owner_id'],false,NULL,NULL,'id');
    ALTER SCHEMA public OWNER TO postgres;
    ALTER SCHEMA techerp_api OWNER TO postgres;
    DO $$DECLARE f regprocedure;t regclass;BEGIN
      FOR f IN SELECT p.oid::regprocedure FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname IN('public','techerp_api') LOOP EXECUTE format('ALTER FUNCTION %s OWNER TO postgres',f); END LOOP;
      FOR t IN SELECT c.oid::regclass FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind='r' LOOP EXECUTE format('ALTER TABLE %s OWNER TO postgres',t); END LOOP;
    END $$;
  `);
  await db`insert into workspaces(id,created_by) values(${W},${O}),(${B},${O})`;
  await db`insert into profiles(id,active_workspace_id) values(${U},${W})`;
  await db`insert into workspace_members(workspace_id,user_id) values(${W},${U}),(${B},${U})`;
  await db`insert into job_roles(id,workspace_id) values(${R},${W})`;
  await db`insert into user_job_roles(role_id,user_id,workspace_id,owner_id) values(${R},${U},${W},${U})`;
  await db`insert into permission_sets(id,workspace_id,module) values(${S},${W},'techsales')`;
  await db`insert into user_permission_sets(user_id,set_id,workspace_id,owner_id) values(${U},${S},${W},${U})`;
  for (const key of keys) {
    await db`insert into permissions(key) values(${key})`;
    await db`insert into permission_set_items(set_id,permission_key) values(${S},${key})`;
  }
  await db`insert into legal_entities(id,workspace_id,name,cnpj,active,is_default) values(${E},${W},'Emissora A','11111111000191',true,true),(${E2},${W},'Emissora B','22222222000191',true,false),(${INACTIVE},${W},'Inativa','33333333000191',false,false),(${FOREIGN},${B},'Outro workspace','44444444000191',true,true)`;
  await db`insert into deals(id,workspace_id,owner_id,legal_entity_id) values(${D},${W},${U},${E})`;
  await db`insert into quotes(id,workspace_id,owner_id,deal_id,legal_entity_id,title) values(${Q},${W},${U},${D},${E},'Rascunho')`;
  await db`insert into quotes(id,workspace_id,owner_id,deal_id,legal_entity_id,title,status,accepted_at) values(${ACCEPTED},${W},${U},${D},${E},'Aceita','accepted',now())`;
}

export async function stopQuoteIssuerFixture() {
  if (db) await db.end();
  if (started && native)
    execFileSync(pgBin + "pg_ctl", ["-D", join(temporary, "data"), "-m", "fast", "-w", "stop"], {
      stdio: "pipe",
      timeout: 15000,
    });
  if (started && !native) docker("rm", "-f", "-v", container);
  if (temporary) rmSync(temporary, { recursive: true, force: true });
}
