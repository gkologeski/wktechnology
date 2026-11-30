import { disposablePostgresStorageArgs } from "../../../tests/fixtures/disposable-postgres-storage";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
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
const container = "techerp-hist-attest-" + randomUUID();
const W = "aaaaaaaa-0000-4000-8000-000000000001",
  B = "aaaaaaaa-0000-4000-8000-000000000002";
const U_REVIEWER = "bbbbbbbb-0000-4000-8000-000000000001",
  U_SIGNER = "bbbbbbbb-0000-4000-8000-000000000002",
  U_SIGNER_2 = "bbbbbbbb-0000-4000-8000-000000000003";
const R_REVIEWER = "30000000-0000-4000-8000-000000000001",
  R_SIGNER = "30000000-0000-4000-8000-000000000002",
  R_SIGNER_2 = "30000000-0000-4000-8000-000000000003";
const C = "cccccccc-0000-4000-8000-000000000001",
  L = "dddddddd-0000-4000-8000-000000000001";
const D = "eeeeeeee-0000-4000-8000-000000000001",
  K = "ffffffff-0000-4000-8000-000000000001",
  E = "ffffffff-0000-4000-8000-000000000010";
const FULL_CHECKLIST = {
  pdf_reviewed: true,
  parties_match: true,
  values_and_payment_match: true,
  term_and_scope_match: true,
  no_material_changes: true,
};
const JUSTIFICATION =
  "PDF externo confrontado com o contrato atual; revisão explícita da divergência histórica.";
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
    CREATE SCHEMA storage;CREATE SCHEMA extensions;CREATE EXTENSION pgcrypto SCHEMA extensions;
    CREATE TABLE auth.users(id uuid PRIMARY KEY,email text);
    ALTER TABLE profiles ADD COLUMN full_name text;
    ALTER TABLE job_roles ADD COLUMN restricted_visibility boolean DEFAULT false;
    ALTER TABLE companies ADD COLUMN name text,ADD COLUMN legal_name text,ADD COLUMN cnpj text,ADD COLUMN deleted_at timestamptz;
    ALTER TABLE contacts ADD COLUMN email text,ADD COLUMN first_name text,ADD COLUMN last_name text,ADD COLUMN custom_fields jsonb,ADD COLUMN phone text,ADD COLUMN hs_raw jsonb,ADD COLUMN mobile_phone text,ADD COLUMN portal_token text,ADD COLUMN phone_digits text,ADD COLUMN mobile_phone_digits text,ADD COLUMN whatsapp_e164 text,ADD COLUMN whatsapp_digits text;
    ALTER TABLE deals ADD COLUMN company_id uuid,ADD COLUMN deleted_at timestamptz;
    CREATE TABLE legal_entities(id uuid PRIMARY KEY,workspace_id uuid,name text,cnpj text,active boolean,nfse_settings jsonb,payments_settings jsonb);
    CREATE TABLE contracts(id uuid PRIMARY KEY,workspace_id uuid,owner_id uuid,assigned_to uuid,number text,title text,role text,document_kind text,parent_contract_id uuid,hiring_request_origin uuid,deal_id uuid,counterparty_company_id uuid,counterparty_contact_id uuid,counterparty_kind text,contracting_legal_entity_id uuid,status text,starts_at date,ends_at date,total_value numeric,payment_terms jsonb,body_html text,public_token text,hiring_person_id uuid,legal_entity_id uuid);
    CREATE TABLE services(id uuid PRIMARY KEY,workspace_id uuid,contract_id uuid,owner_id uuid,assigned_to uuid,name text,status text,quantity numeric,unit_price numeric,currency text,starts_at date,created_at timestamptz DEFAULT now(),updated_at timestamptz DEFAULT now());
    CREATE TABLE contract_drafts(id uuid PRIMARY KEY,workspace_id uuid,deal_id uuid,title text,status text,revision integer,client_decided_at timestamptz,client_note text,updated_at timestamptz DEFAULT now());
    CREATE TABLE contract_events(id uuid PRIMARY KEY,workspace_id uuid,contract_id uuid,event_type text,created_at timestamptz DEFAULT now());
    CREATE TABLE contract_service_signature_anchors(contract_id uuid,workspace_id uuid);
    CREATE TABLE hiring_commercial_contracts(contract_id uuid,workspace_id uuid);
    CREATE TABLE hiring_contract_evidence(id uuid PRIMARY KEY,contract_id uuid,workspace_id uuid,kind text,revoked_at timestamptz,contract_hash text,recorded_at timestamptz,file_path text,file_hash text,document_id uuid,document_hash text,customer_signer_id uuid,issuer_signer_id uuid,signed_on date,reference text,note text,revocation_reason text);
    CREATE TABLE hiring_signature_events(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),workspace_id uuid,contract_id uuid,actor_id uuid,kind text,details jsonb,created_at timestamptz DEFAULT now());
    CREATE TABLE contract_forsign_operations(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),workspace_id uuid,contract_id uuid,evidence_id uuid,contract_hash text,operation_id bigint,members jsonb,requested_members jsonb,completed_at timestamptz,created_at timestamptz DEFAULT now());
    CREATE TABLE contract_signature_participants(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),workspace_id uuid,evidence_id uuid,contact_id uuid);
    CREATE TABLE storage.objects(bucket_id text,name text,user_metadata jsonb);
    CREATE TABLE esign_documents(id uuid,workspace_id uuid,status text,sealed_at timestamptz,completed_at timestamptz,content_hash text,body text,expires_at timestamptz);
    CREATE TABLE esign_signers(id uuid,document_id uuid,workspace_id uuid,email text,status text,signed_at timestamptz);
    CREATE TABLE ats_offers(esign_document_id uuid);
    CREATE TABLE work_resource_catalog(resource text PRIMARY KEY,table_name name,responsible_columns text[],parent_column name,parent_resource text,shared boolean);
    INSERT INTO work_resource_catalog VALUES('techcontracts.contracts','contracts',ARRAY['assigned_to','owner_id'],NULL,NULL,false),('techservice.services','services',ARRAY['assigned_to','owner_id'],NULL,NULL,false),('techcontracts.audit','contract_events',ARRAY[]::text[],'contract_id','techcontracts.contracts',false);
    CREATE TABLE attestation_fixture_hidden(kind text,id uuid,PRIMARY KEY(kind,id));
    GRANT SELECT ON attestation_fixture_hidden TO authenticated;
    -- The out-of-scope TechHire chain is strictly denied in this fixture. Its
    -- authority is never substituted by an allowing boolean.
    CREATE FUNCTION hiring_formalization_valid(i uuid) RETURNS boolean LANGUAGE sql AS $$SELECT false$$;
    CREATE FUNCTION hiring_formalization_signed(w uuid,i uuid) RETURNS boolean LANGUAGE sql AS $$SELECT false$$;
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
    ["0222_order4_sales_prepare.sql", "sales_access_context"],
    ["0222_order4_sales_prepare.sql", "sales_context_access"],
    ["0228_order5_fields_prepare.sql", "shared_field_context"],
    ["0228_order5_fields_prepare.sql", "shared_field_mode_for"],
    ["0228_order5_fields_prepare.sql", "shared_field_mask_row"],
    ["0309_hiring_signature_evidence.sql", "hiring_signature_access"],
    ["0309_hiring_signature_evidence.sql", "hiring_contract_fingerprint"],
    ["0309_hiring_signature_evidence.sql", "hiring_contract_signature_reason"],
  ])
    await db.unsafe(sourceFunction("drizzle/migrations/" + file, name));
  await db.unsafe(
    sourceFunction(
      "supabase/migrations/20260702201807_dbc392d9-6c74-4c4e-a34f-e3949206f95f.sql",
      "user_has_permission",
    ),
  );
  const sales = readFileSync("drizzle/migrations/0222_order4_sales_prepare.sql", "utf8"),
    tail = sales.slice(sales.lastIndexOf("CREATE OR REPLACE FUNCTION public.sales_record_access("));
  await db.unsafe(tail.slice(0, tail.indexOf("END $$;") + 7));
  await db.unsafe(`
    GRANT SELECT ON services,contract_drafts,contract_events,companies,deals TO authenticated;
    -- Production 0219/0230/0215 use column grants; private token/integration
    -- columns must remain unreadable even for the scoped diagnostic's owner.
    GRANT SELECT(id,workspace_id,owner_id,assigned_to,number,title,role,document_kind,parent_contract_id,deal_id,counterparty_company_id,counterparty_contact_id,counterparty_kind,contracting_legal_entity_id,status,starts_at,ends_at,total_value,payment_terms,body_html) ON contracts TO authenticated;
    GRANT SELECT(id,workspace_id,owner_id,assigned_to,first_name,last_name,custom_fields) ON contacts TO authenticated;
    GRANT SELECT(id,workspace_id,name,cnpj,active) ON legal_entities TO authenticated;
    ALTER TABLE contracts ENABLE ROW LEVEL SECURITY;ALTER TABLE services ENABLE ROW LEVEL SECURITY;ALTER TABLE contract_drafts ENABLE ROW LEVEL SECURITY;ALTER TABLE contract_events ENABLE ROW LEVEL SECURITY;ALTER TABLE deals ENABLE ROW LEVEL SECURITY;ALTER TABLE companies ENABLE ROW LEVEL SECURITY;ALTER TABLE contacts ENABLE ROW LEVEL SECURITY;ALTER TABLE legal_entities ENABLE ROW LEVEL SECURITY;
    CREATE POLICY contract_read ON contracts FOR SELECT TO authenticated USING(work_record_access('techcontracts.contracts',id,'view'));
    CREATE POLICY service_read ON services FOR SELECT TO authenticated USING(work_record_access('techservice.services',id,'view'));
    CREATE POLICY draft_read ON contract_drafts FOR SELECT TO authenticated USING(is_workspace_member(workspace_id,auth.uid()) AND user_has_permission(auth.uid(),workspace_id,'techcontracts.contract_drafts.view.workspace'));
    CREATE POLICY event_read ON contract_events FOR SELECT TO authenticated USING(work_record_access('techcontracts.audit',id,'view'));
    CREATE POLICY deals_read ON deals FOR SELECT TO authenticated USING(sales_context_access(sales_access_context(),workspace_id,'techsales.deals','view',ARRAY[coalesce(assigned_to,owner_id)]));
    CREATE POLICY companies_read ON companies FOR SELECT TO authenticated USING(sales_context_access(sales_access_context(),workspace_id,'techsales.companies','view',ARRAY[coalesce(assigned_to,owner_id)]));
    CREATE POLICY contacts_read ON contacts FOR SELECT TO authenticated USING(sales_context_access(sales_access_context(),workspace_id,'techsales.contacts','view',ARRAY[coalesce(assigned_to,owner_id)]));
    CREATE POLICY ws_legal_entities_select ON legal_entities FOR SELECT TO authenticated USING(workspace_id IN(SELECT current_user_workspaces()));
    CREATE POLICY companies_hidden ON companies AS RESTRICTIVE FOR SELECT TO authenticated USING(NOT EXISTS(SELECT 1 FROM attestation_fixture_hidden h WHERE h.kind='company' AND h.id=companies.id));
    CREATE POLICY contacts_hidden ON contacts AS RESTRICTIVE FOR SELECT TO authenticated USING(NOT EXISTS(SELECT 1 FROM attestation_fixture_hidden h WHERE h.kind='contact' AND h.id=contacts.id));
    CREATE POLICY legal_hidden ON legal_entities AS RESTRICTIVE FOR SELECT TO authenticated USING(NOT EXISTS(SELECT 1 FROM attestation_fixture_hidden h WHERE h.kind='legal_entity' AND h.id=legal_entities.id));
    CREATE POLICY contract_hidden ON contracts AS RESTRICTIVE FOR SELECT TO authenticated USING(NOT EXISTS(SELECT 1 FROM attestation_fixture_hidden h WHERE h.kind='contract' AND h.id=contracts.id));
    CREATE POLICY service_hidden ON services AS RESTRICTIVE FOR SELECT TO authenticated USING(NOT EXISTS(SELECT 1 FROM attestation_fixture_hidden h WHERE h.kind='service' AND h.id=services.id));
    CREATE POLICY draft_hidden ON contract_drafts AS RESTRICTIVE FOR SELECT TO authenticated USING(NOT EXISTS(SELECT 1 FROM attestation_fixture_hidden h WHERE h.kind='draft' AND h.id=contract_drafts.id));
    CREATE POLICY deal_hidden ON deals AS RESTRICTIVE FOR SELECT TO authenticated USING(NOT EXISTS(SELECT 1 FROM attestation_fixture_hidden h WHERE h.kind='deal' AND h.id=deals.id));
    INSERT INTO shared_field_catalog(resource,table_name,field,configurable,guard_fields) VALUES
      ('techsales.companies','companies','name',true,ARRAY['name']),
      ('techsales.companies','companies','legal_name',true,ARRAY['legal_name']),
      ('techsales.companies','companies','cnpj',true,ARRAY['cnpj']),
      ('techsales.contacts','contacts','first_name',true,ARRAY['first_name']),
      ('techsales.contacts','contacts','custom_fields',true,ARRAY['custom_fields']),
      ('techfinance.legal_entities','legal_entities','name',true,ARRAY['name']),
      ('techfinance.legal_entities','legal_entities','cnpj',true,ARRAY['cnpj']),
      ('techcontracts.contracts','contracts','total_value',true,ARRAY['total_value']),
      ('techcontracts.contracts','contracts','payment_terms',true,ARRAY['payment_terms']),
      ('techcontracts.contracts','contracts','body_html',false,ARRAY['total_value']),
      ('techservice.services','services','unit_price',true,ARRAY['unit_price']),
      ('techservice.services','services','quantity',true,ARRAY['quantity']),
      ('techcontracts.contract_drafts','contract_drafts','client_note',true,ARRAY['client_note']);
  `);
  await db.unsafe(
    "ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO authenticated,service_role",
  );
  await db.unsafe(
    readFileSync("drizzle/migrations/0511_contract_historical_signature_attestation.sql", "utf8"),
  );
  await db.unsafe(
    readFileSync("drizzle/migrations/0512_contract_joint_signer_attestation.sql", "utf8"),
  );
  await db.unsafe(
    readFileSync("drizzle/migrations/0513_contract_signature_attestation_hardening.sql", "utf8"),
  );
  await db.unsafe(
    readFileSync("drizzle/migrations/0514_signature_snapshot_column_read.sql", "utf8"),
  );
}, 120000);

afterAll(async () => {
  if (db) await db.end();
  if (started) dockerRun("rm", "-f", "-v", container);
  if (nativeStarted)
    execFileSync(pgBin + "pg_ctl", ["-D", join(temporary, "data"), "-m", "fast", "-w", "stop"], {
      stdio: "pipe",
      timeout: 30000,
    });
  if (temporary) rmSync(temporary, { recursive: true, force: true });
});

async function asUser<T>(userId: string, fn: (tx: typeof db) => Promise<T>, readOnly = false) {
  return db.begin(async (tx) => {
    const session = randomUUID();
    if (readOnly) await tx`insert into view_as_sessions(session_id,mode)values(${session},'role')`;
    await tx`select set_config('request.jwt.claims',${JSON.stringify({ sub: userId, role: "authenticated", session_id: session })},true)`;
    await tx.unsafe("SET LOCAL ROLE authenticated");
    return fn(tx as unknown as typeof db);
  });
}
beforeEach(async () => {
  await db.unsafe(`
    TRUNCATE public.contract_signature_attestations, public.hiring_signature_events,
      public.contract_forsign_operations, public.contract_signature_participants,
      public.contract_service_signature_anchors, public.contract_events, public.contract_drafts,
      public.services, public.hiring_contract_evidence, public.contracts, public.deals,
      public.legal_entities, public.companies, public.contacts, public.job_role_permission_overrides, public.user_job_roles, public.job_roles, public.field_permission_rules, public.attestation_fixture_hidden, public.view_as_sessions,
      public.permission_sets,public.user_permission_sets,public.permission_set_items,public.job_role_sets,public.job_role_set_replacements,
      public.workspace_members, public.profiles, public.workspaces, auth.users, storage.objects CASCADE;
  `);

  await db`INSERT INTO public.workspaces(id) VALUES (${W}), (${B})`;
  await db`INSERT INTO auth.users(id, email) VALUES (${U_REVIEWER}, 'juridico@wktechnology.com.br'), (${U_SIGNER}, 'guilherme@wktechnology.com.br')`;
  await db`INSERT INTO public.profiles(id, full_name, active_workspace_id) VALUES (${U_REVIEWER}, 'Revisor Jurídico', ${W}), (${U_SIGNER}, 'Guilherme Signatário', ${W})`;
  await db`INSERT INTO public.workspace_members(workspace_id,user_id,status) VALUES (${W}, ${U_REVIEWER}, 'active'), (${W}, ${U_SIGNER}, 'active'),(${B},${U_REVIEWER},'active')`;
  await db`INSERT INTO job_roles(id,workspace_id)values(${R_REVIEWER},${W}),(${R_SIGNER},${W})`;
  await db`INSERT INTO user_job_roles(role_id,user_id,workspace_id)values(${R_REVIEWER},${U_REVIEWER},${W}),(${R_SIGNER},${U_SIGNER},${W})`;
  for (const role of [R_REVIEWER, R_SIGNER])
    for (const key of [
      "techcontracts.contracts.view.workspace",
      "techcontracts.signature_evidence.view.workspace",
      "techcontracts.signature_evidence.attest.workspace",
      "techservice.services.view.workspace",
      "techcontracts.contract_drafts.view.workspace",
      "techcontracts.audit.view.workspace",
      "techsales.deals.view.workspace",
      "techsales.companies.view.workspace",
      "techsales.contacts.view.workspace",
    ])
      await db`INSERT INTO job_role_permission_overrides(workspace_id,role_id,permission_key,effect)values(${W},${role},${key},'grant')`;
  await db`INSERT INTO auth.users(id,email)VALUES(${U_SIGNER_2},'second-signer@example.test')`;
  await db`INSERT INTO profiles(id,full_name,active_workspace_id)VALUES(${U_SIGNER_2},'Second signer',${W})`;
  await db`INSERT INTO workspace_members(workspace_id,user_id,status)VALUES(${W},${U_SIGNER_2},'active')`;
  await db`INSERT INTO job_roles(id,workspace_id)VALUES(${R_SIGNER_2},${W})`;
  await db`INSERT INTO user_job_roles(role_id,user_id,workspace_id)VALUES(${R_SIGNER_2},${U_SIGNER_2},${W})`;
  await db`INSERT INTO job_role_permission_overrides(workspace_id,role_id,permission_key,effect)
    SELECT workspace_id,${R_SIGNER_2},permission_key,effect FROM job_role_permission_overrides WHERE role_id=${R_SIGNER}`;
  await db`INSERT INTO public.companies(id, workspace_id, name, cnpj) VALUES (${C}, ${W}, 'NEXID LTDA', '12.345.678/0001-99')`;
  await db`INSERT INTO public.legal_entities(id, workspace_id, active, cnpj, name) VALUES (${L}, ${W}, true, '11.222.333/0001-81', 'GM Kologeski & Cia Ltda ME')`;
  await db`INSERT INTO public.deals(id, workspace_id, company_id) VALUES (${D}, ${W}, ${C})`;
  await db`INSERT INTO public.contracts(id, workspace_id, owner_id, number, title, role, document_kind, parent_contract_id, hiring_request_origin, deal_id, counterparty_company_id, contracting_legal_entity_id, status, starts_at, ends_at, total_value, body_html)
    VALUES (${K}, ${W}, ${U_REVIEWER}, 'C-202611-5749', 'Aditivo_NEXID', 'provider', 'amendment', NULL, NULL, ${D}, ${C}, ${L}, 'active', current_date - 5, current_date + 30, 18870, '<p>Versão atual com serviço ativo</p>')`;

  // Historical evidence has a DIFFERENT contract_hash than the canonical current fingerprint
  const signedHash = "ed3a3998782f1636eff9f46963890e33d5b485510239c7c36e5504904f267847";
  const fileHash = "f999920a6944a3de7ab854ab91f9d3fa64683608c8d52e73c37b40d8093ca146";
  const filePath = `${W}/${K}/forsign-803.pdf`;
  await db`INSERT INTO public.hiring_contract_evidence(id, contract_id, workspace_id, kind, contract_hash, recorded_at, file_path, file_hash, signed_on, reference, note)
    VALUES (${E}, ${K}, ${W}, 'external', ${signedHash}, now() - interval '10 days', ${filePath}, ${fileHash}, current_date - 10, 'ForSign · operação 803', 'ForSign concluído')`;
  await db`INSERT INTO storage.objects(bucket_id, name, user_metadata) VALUES ('contract-signature-evidence', ${filePath}, ${db.json({ sha256: fileHash })})`;
  await db`INSERT INTO public.contract_forsign_operations(workspace_id, contract_id, evidence_id, contract_hash, operation_id, members, completed_at)
    VALUES (${W}, ${K}, ${E}, ${signedHash}, 803, ${db.json([{ name: "Guilherme", email: "guilherme@wktechnology.com.br", role: "CONTRATADO" }])}, now() - interval '10 days')`;
  await db`UPDATE contract_forsign_operations SET members=members||'[{"name":"Second signer","email":"second-signer@example.test","role":"CONTRATANTE"}]'::jsonb WHERE contract_id=${K}`;
  await db`INSERT INTO public.services(id, workspace_id, contract_id, owner_id, name, status, quantity, unit_price, currency, updated_at)
    VALUES (${randomUUID()}, ${W}, ${K}, ${U_REVIEWER}, 'Consultoria Técnica', 'active', 111, 170, 'BRL', now() - interval '9 days')`;
});

it("historical attestation allows authorized active non-signer and unblocks commercial journey without unlocking TechHire", async () => {
  const diagBefore = await asUser(
    U_REVIEWER,
    (tx) => tx`SELECT public.contract_historical_evidence_diagnostic(${W}, ${K}) AS d`,
  );
  const dBefore = diagBefore[0]!.d as {
    current_fingerprint: string;
    journey_reason: string | null;
    can_attest: boolean;
    has_service_anchor: boolean;
    candidates: { evidence_id: string; caller_is_signer: boolean; storage_verified: boolean }[];
  };
  expect(dBefore.can_attest).toBe(true);
  expect(dBefore.has_service_anchor).toBe(false);
  expect(dBefore.journey_reason).toContain("Assinatura verificável da versão atual ausente");
  expect(dBefore.candidates).toHaveLength(1);
  expect(dBefore.candidates[0]!.caller_is_signer).toBe(false);
  expect(dBefore.candidates[0]!.storage_verified).toBe(true);

  const attested = await asUser(
    U_REVIEWER,
    (tx) =>
      tx`SELECT public.contract_attest_historical_evidence(${W}, ${K}, ${E}, ${dBefore.current_fingerprint}, 'attested', ${tx.json(FULL_CHECKLIST)}, ${JUSTIFICATION}, true) AS id`,
  );
  expect(attested[0]!.id).toBeTruthy();

  const ctx = await asUser(
    U_REVIEWER,
    (tx) => tx`SELECT public.hiring_contract_signature_context(${W}, ${K}) AS c`,
  );
  const c = ctx[0]!.c as {
    reason: string | null;
    journey_reason: string | null;
    attestations: unknown[];
  };
  expect(c.journey_reason).toBeNull();
  expect(c.reason).not.toBeNull();
  expect(c.attestations).toHaveLength(1);

  const events = await db`SELECT kind FROM public.hiring_signature_events WHERE contract_id = ${K}`;
  expect(events.map((e) => e.kind)).toContain("external_attested");

  // Subsequent edit invalidates the attestation automatically
  await db`UPDATE public.contracts SET body_html = '<p>Alteração posterior não assinada</p>' WHERE id = ${K}`;
  const ctxAfterEdit = await asUser(
    U_REVIEWER,
    (tx) => tx`SELECT public.hiring_contract_signature_context(${W}, ${K}) AS c`,
  );
  expect((ctxAfterEdit[0]!.c as { journey_reason: string | null }).journey_reason).toContain(
    "Assinatura verificável da versão atual ausente",
  );
});

it("historical attestation rejects missing permission", async () => {
  await db`DELETE FROM public.job_role_permission_overrides WHERE role_id = ${R_REVIEWER} AND permission_key = 'techcontracts.signature_evidence.attest.workspace'`;
  const diag = await asUser(
    U_REVIEWER,
    (tx) => tx`SELECT public.contract_historical_evidence_diagnostic(${W}, ${K}) AS d`,
  );
  const fp = (diag[0]!.d as { current_fingerprint: string; can_attest: boolean })
    .current_fingerprint;
  expect((diag[0]!.d as { can_attest: boolean }).can_attest).toBe(false);

  await expect(
    asUser(
      U_REVIEWER,
      (tx) =>
        tx`SELECT public.contract_attest_historical_evidence(${W}, ${K}, ${E}, ${fp}, 'attested', ${tx.json(FULL_CHECKLIST)}, ${JUSTIFICATION}, true)`,
    ),
  ).rejects.toThrow("Sem permissão para atestar evidência histórica");
});

it("historical attestation rejects explicit deny", async () => {
  await db`UPDATE public.job_role_permission_overrides SET effect='deny' WHERE role_id=${R_REVIEWER} AND permission_key='techcontracts.signature_evidence.attest.workspace'`;
  const diag = await asUser(
    U_REVIEWER,
    (tx) => tx`SELECT public.contract_historical_evidence_diagnostic(${W}, ${K}) AS d`,
  );
  const fp = (diag[0]!.d as { current_fingerprint: string }).current_fingerprint;
  await expect(
    asUser(
      U_REVIEWER,
      (tx) =>
        tx`SELECT public.contract_attest_historical_evidence(${W}, ${K}, ${E}, ${fp}, 'attested', ${tx.json(FULL_CHECKLIST)}, ${JUSTIFICATION}, true)`,
    ),
  ).rejects.toThrow("Sem permissão para atestar evidência histórica");
});

it("historical attestation rejects foreign workspace", async () => {
  await db`UPDATE public.profiles SET active_workspace_id = ${B} WHERE id = ${U_REVIEWER}`;
  await expect(
    asUser(
      U_REVIEWER,
      (tx) => tx`SELECT public.contract_historical_evidence_diagnostic(${W}, ${K})`,
    ),
  ).rejects.toMatchObject({ code: "42501" });
  await expect(
    asUser(
      U_REVIEWER,
      (tx) =>
        tx`SELECT public.contract_attest_historical_evidence(${W}, ${K}, ${E}, ${"a".repeat(64)}, 'attested', ${tx.json(FULL_CHECKLIST)}, ${JUSTIFICATION}, true)`,
    ),
  ).rejects.toThrow("Sem permissão para atestar evidência histórica");
});

it("historical attestation rejects inactive member", async () => {
  await db`UPDATE public.workspace_members SET status = 'inactive' WHERE workspace_id = ${W} AND user_id = ${U_REVIEWER}`;
  await expect(
    asUser(
      U_REVIEWER,
      (tx) => tx`SELECT public.contract_historical_evidence_diagnostic(${W}, ${K})`,
    ),
  ).rejects.toMatchObject({ code: "42501" });
  await expect(
    asUser(
      U_REVIEWER,
      (tx) =>
        tx`SELECT public.contract_attest_historical_evidence(${W}, ${K}, ${E}, ${"a".repeat(64)}, 'attested', ${tx.json(FULL_CHECKLIST)}, ${JUSTIFICATION}, true)`,
    ),
  ).rejects.toThrow("Sem permissão para atestar evidência histórica");
});

it("keeps signer first approval pending, divergent decision blocked, read-only block and direct write denial", async () => {
  const diagSigner = await asUser(
    U_SIGNER,
    (tx) => tx`SELECT public.contract_historical_evidence_diagnostic(${W}, ${K}) AS d`,
  );
  const dSigner = diagSigner[0]!.d as {
    current_fingerprint: string;
    candidates: { caller_is_signer: boolean }[];
  };
  expect(dSigner.candidates[0]!.caller_is_signer).toBe(true);

  await asUser(
    U_SIGNER,
    (tx) =>
      tx`SELECT public.contract_attest_historical_evidence(${W},${K},${E},${dSigner.current_fingerprint},'attested',${tx.json(FULL_CHECKLIST)},${JUSTIFICATION},true)`,
  );
  const pending = await asUser(
    U_SIGNER,
    (tx) => tx`SELECT hiring_contract_signature_context(${W},${K}) c`,
  );
  expect(pending[0].c.journey_reason).toContain("Assinatura verificável");
  expect(pending[0].c.attestations[0]).toMatchObject({
    approval_status: "pending_second_approval",
    effective: false,
  });

  // Read-only view ("Ver como") blocked
  await expect(
    asUser(
      U_REVIEWER,
      (tx) =>
        tx`SELECT public.contract_attest_historical_evidence(${W}, ${K}, ${E}, ${dSigner.current_fingerprint}, 'attested', ${tx.json(FULL_CHECKLIST)}, ${JUSTIFICATION}, true)`,
      true,
    ),
  ).rejects.toThrow("Sem permissão para atestar evidência histórica");

  // Divergent decision keeps journey blocked and writes audit event
  await asUser(
    U_REVIEWER,
    (tx) =>
      tx`SELECT public.contract_attest_historical_evidence(${W}, ${K}, ${E}, ${dSigner.current_fingerprint}, 'divergent', ${tx.json({ pdf_reviewed: true })}, ${JUSTIFICATION}, true)`,
  );
  const ctxAfterDiv = await asUser(
    U_REVIEWER,
    (tx) => tx`SELECT public.hiring_contract_signature_context(${W}, ${K}) AS c`,
  );
  expect((ctxAfterDiv[0]!.c as { journey_reason: string | null }).journey_reason).toContain(
    "Assinatura verificável da versão atual ausente",
  );

  // Direct INSERT on contract_signature_attestations is blocked for authenticated
  await expect(
    asUser(
      U_REVIEWER,
      (tx) =>
        tx`INSERT INTO public.contract_signature_attestations(workspace_id, contract_id, evidence_id, signed_fingerprint, current_fingerprint, decision, justification, attested_by)
         VALUES (${W}, ${K}, ${E}, ${"a".repeat(64)}, ${dSigner.current_fingerprint}, 'attested', ${JUSTIFICATION}, ${U_REVIEWER})`,
    ),
  ).rejects.toThrow("permission denied");
});

type HardeningDiagnostic = {
  current_fingerprint: string;
  can_attest: boolean;
  journey_reason: string | null;
  comparison: Record<string, boolean>;
  contract_summary: { total_value: number | null; payment_terms?: unknown; services: unknown[] };
  candidates: {
    subsequent_services: unknown[];
    subsequent_drafts: unknown[];
    subsequent_events: unknown[];
    comparison: Record<string, boolean>;
    attestations: {
      id: string;
      effective: boolean;
      superseded: boolean;
      revoked_at: string | null;
      matches_current: boolean;
    }[];
  }[];
};
async function diagnostic() {
  const rows = await asUser(
    U_REVIEWER,
    (tx) => tx`select contract_historical_evidence_diagnostic(${W},${K}) d`,
  );
  return rows[0].d as HardeningDiagnostic;
}
async function decide(decision: "attested" | "divergent", fingerprint?: string) {
  const fp = fingerprint ?? (await diagnostic()).current_fingerprint;
  return asUser(
    U_REVIEWER,
    (tx) =>
      tx`select contract_attest_historical_evidence(${W},${K},${E},${fp},${decision},${tx.json(decision === "attested" ? FULL_CHECKLIST : { pdf_reviewed: true })},${JUSTIFICATION},true) id`,
  );
}
it("a later divergent decision supersedes attestation for the same evidence and fingerprint, with explicit reattestation permitted", async () => {
  const before =
    await db`select to_jsonb(c) c,(select jsonb_agg(e) from hiring_contract_evidence e) evidence,(select jsonb_agg(o) from contract_forsign_operations o) operations from contracts c where id=${K}`;
  const first = (await decide("attested"))[0].id as string;
  expect((await diagnostic()).journey_reason).toBeNull();
  await decide("divergent");
  const divergent = await diagnostic();
  expect(divergent.journey_reason).toContain("Assinatura verificável");
  expect(divergent.candidates[0].attestations.find((a) => a.id === first)).toMatchObject({
    effective: false,
    superseded: true,
    matches_current: true,
  });
  expect(
    divergent.candidates[0].attestations.find((a) => a.id === first)?.revoked_at,
  ).not.toBeNull();
  const second = (await decide("attested"))[0].id as string;
  expect(second).not.toBe(first);
  const renewed = await diagnostic();
  expect(renewed.journey_reason).toBeNull();
  expect(renewed.candidates[0].attestations.find((a) => a.id === second)).toMatchObject({
    effective: true,
    superseded: false,
    matches_current: true,
  });
  expect(
    await db`select to_jsonb(c) c,(select jsonb_agg(e) from hiring_contract_evidence e) evidence,(select jsonb_agg(o) from contract_forsign_operations o) operations from contracts c where id=${K}`,
  ).toEqual(before);
  expect(
    (
      await db`select count(*)::integer n from contract_signature_attestations where contract_id=${K}`
    )[0].n,
  ).toBe(3);
});
it("a legacy later divergent row blocks an earlier unrevoked attestation without rewriting its historical fingerprints", async () => {
  const first = (await decide("attested"))[0].id as string;
  await db`insert into contract_signature_attestations(workspace_id,contract_id,evidence_id,signed_fingerprint,current_fingerprint,decision,checklist,justification,attested_by,attested_at)
 select workspace_id,contract_id,evidence_id,signed_fingerprint,current_fingerprint,'divergent','{}',${JUSTIFICATION},attested_by,attested_at+interval '1 second' from contract_signature_attestations where id=${first}`;
  expect((await diagnostic()).journey_reason).toContain("Assinatura verificável");
  expect(
    (await db`select revoked_at from contract_signature_attestations where id=${first}`)[0]
      .revoked_at,
  ).toBeNull();
});
it("actual restrictive contract RLS denies diagnostic and attestation despite otherwise broad keys", async () => {
  const fp = (await diagnostic()).current_fingerprint;
  await db`insert into attestation_fixture_hidden values('contract',${K})`;
  await expect(diagnostic()).rejects.toMatchObject({ code: "42501" });
  await expect(decide("attested", fp)).rejects.toMatchObject({ code: "42501" });
});
it("real own-scope contract authorization does not become workspace-wide through the attestation key", async () => {
  await db`delete from job_role_permission_overrides where role_id=${R_REVIEWER} and permission_key='techcontracts.contracts.view.workspace'`;
  await db`insert into job_role_permission_overrides(workspace_id,role_id,permission_key,effect)values(${W},${R_REVIEWER},'techcontracts.contracts.view.own','grant')`;
  expect((await diagnostic()).can_attest).toBe(true);
  await db`update contracts set owner_id=${U_SIGNER} where id=${K}`;
  await expect(diagnostic()).rejects.toMatchObject({ code: "42501" });
});
it.each(["hidden", "masked"])(
  "honors real %s contract money fields and forbids incomplete financial comparison",
  async (mode) => {
    await db`insert into field_permission_rules(resource,field,mode,workspace_id,role_id)values('techcontracts.contracts','total_value',${mode},${W},${R_REVIEWER})`;
    const d = await diagnostic();
    expect(d.contract_summary.total_value).toBeNull();
    expect(d.comparison).toMatchObject({ available: false, contract_fields_available: false });
    expect(d.can_attest).toBe(false);
    await expect(decide("attested", d.current_fingerprint)).rejects.toMatchObject({
      code: "42501",
    });
  },
);
it.each(["hidden", "masked"])(
  "honors real %s service prices without projecting a false complete services list",
  async (mode) => {
    await db`insert into field_permission_rules(resource,field,mode,workspace_id,role_id)values('techservice.services','unit_price',${mode},${W},${R_REVIEWER})`;
    const d = await diagnostic();
    expect(d.comparison).toMatchObject({ available: false, services_available: false });
    expect(d.contract_summary.services).toEqual([]);
    expect(d.candidates[0].subsequent_services).toEqual([]);
    expect(JSON.stringify(d)).not.toContain('"unit_price":170');
    await expect(decide("attested", d.current_fingerprint)).rejects.toMatchObject({
      code: "42501",
    });
  },
);
it("service restrictive RLS and missing service authority cannot become an empty complete comparison", async () => {
  const service = (await db`select id from services where contract_id=${K}`)[0].id as string;
  await db`insert into attestation_fixture_hidden values('service',${service})`;
  const d = await diagnostic();
  expect(d.can_attest).toBe(false);
  expect(d.comparison.services_available).toBe(false);
  expect(d.contract_summary.services).toEqual([]);
  await expect(decide("attested", d.current_fingerprint)).rejects.toMatchObject({ code: "42501" });
  await db`delete from attestation_fixture_hidden where kind='service'`;
  await db`delete from job_role_permission_overrides where role_id=${R_REVIEWER} and permission_key='techservice.services.view.workspace'`;
  expect((await diagnostic()).comparison.services_available).toBe(false);
});
it("purchase diagnostic never follows an inherited sales deal or leaks client draft notes", async () => {
  await db`insert into contract_drafts(id,workspace_id,deal_id,title,status,revision,client_note)values(${randomUUID()},${W},${D},'CLIENT_ONLY_DRAFT','accepted',1,'CLIENT_ONLY_SECRET_NOTE')`;
  await db`update contracts set role='client',document_kind='main' where id=${K}`;
  const d = await diagnostic();
  expect(d.comparison.drafts_available).toBe(false);
  expect(d.candidates[0].subsequent_drafts).toEqual([]);
  expect(JSON.stringify(d)).not.toContain("CLIENT_ONLY");
});
it("provider draft context uses actual deal/draft RLS and field masks, exposing unavailable state explicitly", async () => {
  const id = randomUUID();
  await db`insert into contract_drafts(id,workspace_id,deal_id,title,status,revision,client_note)values(${id},${W},${D},'VISIBLE_DRAFT','accepted',1,'DRAFT_NOTE_SECRET')`;
  let d = await diagnostic();
  expect(d.comparison.drafts_available).toBe(true);
  expect(d.candidates[0].subsequent_drafts).toHaveLength(1);
  await db`insert into field_permission_rules(resource,field,mode,workspace_id,role_id)values('techcontracts.contract_drafts','client_note','hidden',${W},${R_REVIEWER})`;
  expect(JSON.stringify(await diagnostic())).not.toContain("DRAFT_NOTE_SECRET");
  await db`insert into attestation_fixture_hidden values('draft',${id})`;
  d = await diagnostic();
  expect(d.comparison.drafts_available).toBe(false);
  expect(d.candidates[0].subsequent_drafts).toEqual([]);
  await db`delete from attestation_fixture_hidden where kind='draft'`;
  await db`insert into attestation_fixture_hidden values('deal',${D})`;
  d = await diagnostic();
  expect(d.comparison.drafts_available).toBe(false);
  expect(d.candidates[0].subsequent_drafts).toEqual([]);
});
it("private scoped readers and pre-hardening formatter cannot be invoked by API users", async () => {
  for (const query of [
    "select signature_attestation_private.visible_snapshot($1,$2,null)",
    "select contract_historical_evidence_diagnostic_before_hardening($1,$2)",
    "select hiring_contract_signature_context_before_attestation_hardening($1,$2)",
  ])
    await expect(asUser(U_REVIEWER, (tx) => tx.unsafe(query, [W, K]))).rejects.toMatchObject({
      code: "42501",
    });
});

it("explicit attestation deny prevails over a second real permission-set grant", async () => {
  const set = randomUUID();
  await db`insert into permission_sets(id,workspace_id,module)values(${set},${W},'techcontracts')`;
  await db`insert into user_permission_sets(user_id,set_id,workspace_id)values(${U_REVIEWER},${set},${W})`;
  await db`insert into permission_set_items(set_id,permission_key)values(${set},'techcontracts.signature_evidence.attest.workspace')`;
  await db`update job_role_permission_overrides set effect='deny' where role_id=${R_REVIEWER} and permission_key='techcontracts.signature_evidence.attest.workspace'`;
  expect((await diagnostic()).can_attest).toBe(false);
  await expect(decide("attested")).rejects.toMatchObject({ code: "42501" });
});
it("direct attestation history SELECT respects actual source contract RLS", async () => {
  await decide("attested");
  expect(
    await asUser(
      U_REVIEWER,
      (tx) => tx`select id from contract_signature_attestations where contract_id=${K}`,
    ),
  ).toHaveLength(1);
  await db`insert into attestation_fixture_hidden values('contract',${K})`;
  expect(
    await asUser(
      U_REVIEWER,
      (tx) => tx`select id from contract_signature_attestations where contract_id=${K}`,
    ),
  ).toHaveLength(0);
});

it.each(["company", "legal_entity"])(
  "party comparison is unavailable when actual %s RLS hides its fiscal identity",
  async (kind) => {
    await db`insert into attestation_fixture_hidden values(${kind},${kind === "company" ? C : L})`;
    const d = await diagnostic();
    expect(d.comparison).toMatchObject({ available: false, parties_available: false });
    expect(d.can_attest).toBe(false);
    await expect(decide("attested", d.current_fingerprint)).rejects.toMatchObject({
      code: "42501",
    });
  },
);
it.each(["hidden", "masked"])(
  "canonical %s party identity fields cannot be confirmed as matching",
  async (mode) => {
    await db`insert into field_permission_rules(resource,field,mode,workspace_id,role_id)values('techsales.companies','cnpj',${mode},${W},${R_REVIEWER})`;
    let d = await diagnostic();
    expect(d.comparison).toMatchObject({ available: false, parties_available: false });
    expect(JSON.stringify(d)).not.toContain("12.345.678/0001-99");
    await expect(decide("attested", d.current_fingerprint)).rejects.toMatchObject({
      code: "42501",
    });
    await db`delete from field_permission_rules where resource='techsales.companies'`;
    await db`insert into field_permission_rules(resource,field,mode,workspace_id,role_id)values('techfinance.legal_entities','name',${mode},${W},${R_REVIEWER})`;
    d = await diagnostic();
    expect(d.comparison).toMatchObject({ available: false, parties_available: false });
    expect(JSON.stringify(d)).not.toContain("GM Kologeski");
  },
);
it("PJ comparison never assumes an absent or blank fiscal document is a confirmed match", async () => {
  await db`update companies set cnpj=null where id=${C}`;
  let d = await diagnostic();
  expect(d.comparison.parties_available).toBe(false);
  await db`update companies set cnpj='12.345.678/0001-99' where id=${C}`;
  await db`update legal_entities set name='  ' where id=${L}`;
  d = await diagnostic();
  expect(d.comparison.parties_available).toBe(false);
  await expect(decide("attested", d.current_fingerprint)).rejects.toMatchObject({ code: "42501" });
});
async function selectPf() {
  const contact = randomUUID();
  await db`insert into contacts(id,workspace_id,owner_id,first_name,last_name,custom_fields)values(${contact},${W},${U_REVIEWER},'Prestador','Pessoa física','{"cpf":"123.456.789-00"}'::jsonb)`;
  await db`update contracts set role='client',document_kind='main',counterparty_kind='person',counterparty_company_id=null,counterparty_contact_id=${contact} where id=${K}`;
  return contact;
}
it("PF identity is readable but historical attestation remains unavailable because the fingerprint does not bind CPF", async () => {
  const contact = await selectPf();
  const d = await diagnostic();
  expect(d.comparison).toMatchObject({
    available: false,
    parties_available: false,
    drafts_available: false,
  });
  expect(JSON.stringify(d)).toContain("Prestador Pessoa física");
  expect(JSON.stringify(d)).toContain("123.456.789-00");
  expect(JSON.stringify(d)).not.toContain("NEXID LTDA");
  expect(d.can_attest).toBe(false);
  await expect(decide("attested", d.current_fingerprint)).rejects.toMatchObject({ code: "42501" });
  await db`update contacts set custom_fields='{"cpf":"999.888.777-66"}' where id=${contact}`;
  const changed = await diagnostic();
  expect(changed.current_fingerprint).toBe(d.current_fingerprint);
  expect(changed.can_attest).toBe(false);
  await expect(decide("attested", changed.current_fingerprint)).rejects.toMatchObject({
    code: "42501",
  });
  expect(
    (
      await db`select count(*)::integer n from contract_signature_attestations where contract_id=${K}`
    )[0].n,
  ).toBe(0);
});
it("PF identity hidden by actual contact RLS or missing CPF is explicitly unavailable", async () => {
  const contact = await selectPf();
  await db`insert into attestation_fixture_hidden values('contact',${contact})`;
  let d = await diagnostic();
  expect(d.comparison.parties_available).toBe(false);
  expect(JSON.stringify(d)).not.toContain("123.456.789-00");
  await expect(decide("attested", d.current_fingerprint)).rejects.toMatchObject({ code: "42501" });
  await db`delete from attestation_fixture_hidden where kind='contact'`;
  await db`update contacts set custom_fields='{}' where id=${contact}`;
  d = await diagnostic();
  expect(d.comparison.parties_available).toBe(false);
});
it.each(["hidden", "masked"])(
  "PF %s contact fields cannot leak CPF or enable attestation",
  async (mode) => {
    await selectPf();
    await db`insert into field_permission_rules(resource,field,mode,workspace_id,role_id)values('techsales.contacts','custom_fields',${mode},${W},${R_REVIEWER})`;
    const d = await diagnostic();
    expect(d.comparison).toMatchObject({ available: false, parties_available: false });
    expect(JSON.stringify(d)).not.toContain("123.456.789-00");
    await expect(decide("attested", d.current_fingerprint)).rejects.toMatchObject({
      code: "42501",
    });
  },
);

it("enforces joint two-signer approval, blocks same signer twice, records reduced segregation and invalidates on edit", async () => {
  const diagSigner = await asUser(
    U_SIGNER,
    (tx) => tx`SELECT public.contract_historical_evidence_diagnostic(${W}, ${K}) AS d`,
  );
  const dSigner = diagSigner[0]!.d as {
    caller_user_id: string;
    current_fingerprint: string;
    candidates: { caller_is_signer: boolean }[];
  };
  expect(dSigner.caller_user_id).toBe(U_SIGNER);
  expect(dSigner.candidates[0]!.caller_is_signer).toBe(true);

  // Step 1: First signer submits attestation -> pending_second_approval (journey STILL blocked)
  const firstId = await asUser(
    U_SIGNER,
    (tx) =>
      tx`SELECT public.contract_attest_historical_evidence(${W}, ${K}, ${E}, ${dSigner.current_fingerprint}, 'attested', ${tx.json(FULL_CHECKLIST)}, ${JUSTIFICATION}, true) AS id`,
  );
  expect(firstId[0]!.id).toBeTruthy();

  const ctxAfterFirst = await asUser(
    U_SIGNER,
    (tx) => tx`SELECT public.hiring_contract_signature_context(${W}, ${K}) AS c`,
  );
  const cFirst = ctxAfterFirst[0]!.c as {
    reason: string | null;
    journey_reason: string | null;
    attestations: {
      attestation_mode: string;
      approval_status: string;
      attested_by: string;
      second_attested_by: string | null;
    }[];
  };
  expect(cFirst.journey_reason).toContain("Assinatura verificável da versão atual ausente");
  expect(cFirst.reason).not.toBeNull();
  expect(cFirst.attestations[0]!.attestation_mode).toBe("joint_signers");
  expect(cFirst.attestations[0]!.approval_status).toBe("pending_second_approval");
  expect(cFirst.attestations[0]!.second_attested_by).toBeNull();

  // Same signer cannot perform 2nd approval
  await expect(
    asUser(
      U_SIGNER,
      (tx) =>
        tx`SELECT public.contract_attest_historical_evidence(${W}, ${K}, ${E}, ${dSigner.current_fingerprint}, 'attested', ${tx.json(FULL_CHECKLIST)}, ${JUSTIFICATION}, true)`,
    ),
  ).rejects.toThrow("A mesma pessoa não pode registrar a 1ª e a 2ª aprovação");

  // Step 2: Second distinct signer completes attestation -> completed (journey unblocked, TechHire still blocked)
  const secondJust =
    "Segunda conferência independente do PDF ForSign 803; partes, valor de R$ 18.870 e 111h conferem integralmente.";
  const secondId = await asUser(
    U_SIGNER_2,
    (tx) =>
      tx`SELECT public.contract_attest_historical_evidence(${W}, ${K}, ${E}, ${dSigner.current_fingerprint}, 'attested', ${tx.json(FULL_CHECKLIST)}, ${secondJust}, true) AS id`,
  );
  expect(secondId[0]!.id).toBe(firstId[0]!.id);

  const ctxAfterSecond = await asUser(
    U_SIGNER_2,
    (tx) => tx`SELECT public.hiring_contract_signature_context(${W}, ${K}) AS c`,
  );
  const cSecond = ctxAfterSecond[0]!.c as {
    reason: string | null;
    journey_reason: string | null;
    attestations: {
      attestation_mode: string;
      approval_status: string;
      attested_by: string;
      second_attested_by: string | null;
      second_justification: string | null;
      second_actor_is_signer: boolean | null;
    }[];
  };
  expect(cSecond.journey_reason).toBeNull();
  expect(cSecond.reason).not.toBeNull();
  expect(cSecond.attestations[0]!.attestation_mode).toBe("joint_signers");
  expect(cSecond.attestations[0]!.approval_status).toBe("completed");
  expect(cSecond.attestations[0]!.attested_by).toBe(U_SIGNER);
  expect(cSecond.attestations[0]!.second_attested_by).toBe(U_SIGNER_2);
  expect(cSecond.attestations[0]!.second_justification).toBe(secondJust);
  expect(cSecond.attestations[0]!.second_actor_is_signer).toBe(true);

  const events =
    await db`SELECT kind, details FROM public.hiring_signature_events WHERE contract_id = ${K} ORDER BY created_at`;
  expect(events.map((e) => e.kind)).toEqual([
    "historical_attestation_first_approved",
    "external_attested",
  ]);
  expect((events[1]!.details as { reduced_segregation?: boolean }).reduced_segregation).toBe(true);

  // Contract edit after completion invalidates the joint attestation automatically
  await db`UPDATE public.contracts SET body_html = '<p>Edição após aprovação conjunta</p>' WHERE id = ${K}`;
  const ctxAfterEdit = await asUser(
    U_SIGNER_2,
    (tx) => tx`SELECT public.hiring_contract_signature_context(${W}, ${K}) AS c`,
  );
  expect((ctxAfterEdit[0]!.c as { journey_reason: string | null }).journey_reason).toContain(
    "Assinatura verificável da versão atual ausente",
  );
});

it("invalidates pending 1st approval if contract changes before 2nd approval", async () => {
  const diagBefore = await asUser(
    U_SIGNER,
    (tx) => tx`SELECT public.contract_historical_evidence_diagnostic(${W}, ${K}) AS d`,
  );
  const fp1 = (diagBefore[0]!.d as { current_fingerprint: string }).current_fingerprint;

  await asUser(
    U_SIGNER,
    (tx) =>
      tx`SELECT public.contract_attest_historical_evidence(${W}, ${K}, ${E}, ${fp1}, 'attested', ${tx.json(FULL_CHECKLIST)}, ${JUSTIFICATION}, true)`,
  );

  // Contract edited before 2nd approval
  await db`UPDATE public.contracts SET body_html = '<p>Alteração entre a 1ª e 2ª aprovação</p>' WHERE id = ${K}`;

  // Stale fingerprint rejected
  await expect(
    asUser(
      U_SIGNER_2,
      (tx) =>
        tx`SELECT public.contract_attest_historical_evidence(${W}, ${K}, ${E}, ${fp1}, 'attested', ${tx.json(FULL_CHECKLIST)}, ${JUSTIFICATION}, true)`,
    ),
  ).rejects.toThrow("O contrato foi alterado durante a conferência");

  // Reloading with new fingerprint starts a fresh 1st approval, does NOT complete old pending row
  const diagAfter = await asUser(
    U_SIGNER_2,
    (tx) => tx`SELECT public.contract_historical_evidence_diagnostic(${W}, ${K}) AS d`,
  );
  const fp2 = (diagAfter[0]!.d as { current_fingerprint: string }).current_fingerprint;
  expect(fp2).not.toBe(fp1);

  await asUser(
    U_SIGNER_2,
    (tx) =>
      tx`SELECT public.contract_attest_historical_evidence(${W}, ${K}, ${E}, ${fp2}, 'attested', ${tx.json(FULL_CHECKLIST)}, ${JUSTIFICATION}, true)`,
  );
  const ctx = await asUser(
    U_SIGNER_2,
    (tx) => tx`SELECT public.hiring_contract_signature_context(${W}, ${K}) AS c`,
  );
  expect((ctx[0]!.c as { journey_reason: string | null }).journey_reason).toContain(
    "Assinatura verificável da versão atual ausente",
  );
});

it("closes pending joint approval on divergence, allows independent reviewer as 2nd approver, blocks read-only and direct writes", async () => {
  const diagSigner = await asUser(
    U_SIGNER,
    (tx) => tx`SELECT public.contract_historical_evidence_diagnostic(${W}, ${K}) AS d`,
  );
  const fp = (diagSigner[0]!.d as { current_fingerprint: string }).current_fingerprint;

  // Signer 1 starts joint approval
  const pendingId = await asUser(
    U_SIGNER,
    (tx) =>
      tx`SELECT public.contract_attest_historical_evidence(${W}, ${K}, ${E}, ${fp}, 'attested', ${tx.json(FULL_CHECKLIST)}, ${JUSTIFICATION}, true) AS id`,
  );

  // Read-only view ("Ver como") blocked
  await expect(
    asUser(
      U_SIGNER_2,
      (tx) =>
        tx`SELECT public.contract_attest_historical_evidence(${W}, ${K}, ${E}, ${fp}, 'attested', ${tx.json(FULL_CHECKLIST)}, ${JUSTIFICATION}, true)`,
      true,
    ),
  ).rejects.toThrow("Sem permissão para atestar evidência histórica");

  // Divergent decision by Signer 2 closes the pending request and keeps journey blocked
  await asUser(
    U_SIGNER_2,
    (tx) =>
      tx`SELECT public.contract_attest_historical_evidence(${W}, ${K}, ${E}, ${fp}, 'divergent', ${tx.json({ pdf_reviewed: true })}, ${JUSTIFICATION}, true)`,
  );
  const ctxAfterDiv = await asUser(
    U_REVIEWER,
    (tx) => tx`SELECT public.hiring_contract_signature_context(${W}, ${K}) AS c`,
  );
  expect((ctxAfterDiv[0]!.c as { journey_reason: string | null }).journey_reason).toContain(
    "Assinatura verificável da versão atual ausente",
  );
  const closedPending =
    await db`SELECT revoked_at, revocation_reason FROM public.contract_signature_attestations WHERE id = ${pendingId[0]!.id}`;
  expect(closedPending[0]!.revoked_at).not.toBeNull();
  expect(closedPending[0]!.revocation_reason).toContain("divergência material");

  // Signer 1 starts a new joint approval and independent reviewer completes it as 2nd approver
  const pendingId2 = await asUser(
    U_SIGNER,
    (tx) =>
      tx`SELECT public.contract_attest_historical_evidence(${W}, ${K}, ${E}, ${fp}, 'attested', ${tx.json(FULL_CHECKLIST)}, ${JUSTIFICATION}, true) AS id`,
  );
  await asUser(
    U_REVIEWER,
    (tx) =>
      tx`SELECT public.contract_attest_historical_evidence(${W}, ${K}, ${E}, ${fp}, 'attested', ${tx.json(FULL_CHECKLIST)}, ${JUSTIFICATION}, true)`,
  );
  const completedRow =
    await db`SELECT approval_status, second_attested_by, second_actor_is_signer FROM public.contract_signature_attestations WHERE id = ${pendingId2[0]!.id}`;
  expect(completedRow[0]!.approval_status).toBe("completed");
  expect(completedRow[0]!.second_attested_by).toBe(U_REVIEWER);
  expect(completedRow[0]!.second_actor_is_signer).toBe(false);

  // Direct INSERT and UPDATE on contract_signature_attestations are blocked for authenticated
  await expect(
    asUser(
      U_REVIEWER,
      (tx) =>
        tx`INSERT INTO public.contract_signature_attestations(workspace_id, contract_id, evidence_id, signed_fingerprint, current_fingerprint, decision, justification, attested_by)
         VALUES (${W}, ${K}, ${E}, ${"a".repeat(64)}, ${fp}, 'attested', ${JUSTIFICATION}, ${U_REVIEWER})`,
    ),
  ).rejects.toThrow("permission denied");
  await expect(
    asUser(
      U_SIGNER,
      (tx) =>
        tx`UPDATE public.contract_signature_attestations SET approval_status = 'completed' WHERE id = ${pendingId2[0]!.id}`,
    ),
  ).rejects.toThrow("permission denied");
});

it("a completed joint decision is superseded by divergence and can only restart through a new explicit two-actor cycle", async () => {
  const fp = (await diagnostic()).current_fingerprint;
  const call = (actor: string, decision = "attested") =>
    asUser(
      actor,
      (tx) =>
        tx`select contract_attest_historical_evidence(${W},${K},${E},${fp},${decision},${tx.json(decision === "attested" ? FULL_CHECKLIST : { pdf_reviewed: true })},${JUSTIFICATION},true) id`,
    );
  const first = (await call(U_SIGNER))[0].id as string;
  expect((await diagnostic()).candidates[0].attestations.find((a) => a.id === first)).toMatchObject(
    { effective: false },
  );
  await call(U_SIGNER_2);
  expect((await diagnostic()).candidates[0].attestations.find((a) => a.id === first)).toMatchObject(
    { effective: true },
  );
  await call(U_SIGNER_2, "divergent");
  let d = await diagnostic();
  expect(d.journey_reason).toContain("Assinatura verificável");
  expect(d.candidates[0].attestations.find((a) => a.id === first)).toMatchObject({
    effective: false,
    superseded: true,
  });
  const next = (await call(U_SIGNER))[0].id as string;
  expect(next).not.toBe(first);
  d = await diagnostic();
  expect(d.journey_reason).toContain("Assinatura verificável");
  expect(d.candidates[0].attestations.find((a) => a.id === next)).toMatchObject({
    effective: false,
  });
  await call(U_REVIEWER);
  expect((await diagnostic()).journey_reason).toBeNull();
});
it.each(["missing", "deny", "inactive", "foreign", "readonly", "hidden-source"])(
  "second approval rejects %s authority and leaves the first decision pending",
  async (scenario) => {
    const fp = (await diagnostic()).current_fingerprint;
    const first = await asUser(
      U_SIGNER,
      (tx) =>
        tx`select contract_attest_historical_evidence(${W},${K},${E},${fp},'attested',${tx.json(FULL_CHECKLIST)},${JUSTIFICATION},true) id`,
    );
    if (scenario === "missing")
      await db`delete from job_role_permission_overrides where role_id=${R_SIGNER_2} and permission_key='techcontracts.signature_evidence.attest.workspace'`;
    if (scenario === "deny")
      await db`update job_role_permission_overrides set effect='deny' where role_id=${R_SIGNER_2} and permission_key='techcontracts.signature_evidence.attest.workspace'`;
    if (scenario === "inactive")
      await db`update workspace_members set status='inactive' where workspace_id=${W} and user_id=${U_SIGNER_2}`;
    if (scenario === "foreign") {
      await db`insert into workspace_members(workspace_id,user_id,status)values(${B},${U_SIGNER_2},'active')`;
      await db`update profiles set active_workspace_id=${B} where id=${U_SIGNER_2}`;
    }
    if (scenario === "hidden-source")
      await db`insert into attestation_fixture_hidden values('contract',${K})`;
    await expect(
      asUser(
        U_SIGNER_2,
        (tx) =>
          tx`select contract_attest_historical_evidence(${W},${K},${E},${fp},'attested',${tx.json(FULL_CHECKLIST)},${JUSTIFICATION},true)`,
        scenario === "readonly",
      ),
    ).rejects.toMatchObject({ code: "42501" });
    expect(
      (
        await db`select approval_status,second_attested_by from contract_signature_attestations where id=${first[0].id}`
      )[0],
    ).toMatchObject({ approval_status: "pending_second_approval", second_attested_by: null });
  },
);
it("second approval cannot complete after the original PDF disappears or comparison fields become restricted", async () => {
  const fp = (await diagnostic()).current_fingerprint;
  const first = await asUser(
    U_SIGNER,
    (tx) =>
      tx`select contract_attest_historical_evidence(${W},${K},${E},${fp},'attested',${tx.json(FULL_CHECKLIST)},${JUSTIFICATION},true) id`,
  );
  await db`update storage.objects set user_metadata='{}'`;
  await expect(
    asUser(
      U_SIGNER_2,
      (tx) =>
        tx`select contract_attest_historical_evidence(${W},${K},${E},${fp},'attested',${tx.json(FULL_CHECKLIST)},${JUSTIFICATION},true)`,
    ),
  ).rejects.toThrow("PDF assinado original não verificado");
  await db`update storage.objects set user_metadata='{"sha256":"f999920a6944a3de7ab854ab91f9d3fa64683608c8d52e73c37b40d8093ca146"}'`;
  await db`insert into field_permission_rules(resource,field,mode,workspace_id,role_id)values('techcontracts.contracts','total_value','hidden',${W},${R_SIGNER_2})`;
  await expect(
    asUser(
      U_SIGNER_2,
      (tx) =>
        tx`select contract_attest_historical_evidence(${W},${K},${E},${fp},'attested',${tx.json(FULL_CHECKLIST)},${JUSTIFICATION},true)`,
    ),
  ).rejects.toMatchObject({ code: "42501" });
  expect(
    (
      await db`select approval_status,second_attested_by from contract_signature_attestations where id=${first[0].id}`
    )[0],
  ).toMatchObject({ approval_status: "pending_second_approval", second_attested_by: null });
});
it("guarded public entry ACLs preserve the service transport while old formatters and private helpers remain unavailable", async () => {
  for (const name of [
    "contract_historical_evidence_diagnostic(uuid,uuid)",
    "hiring_contract_signature_context(uuid,uuid)",
  ]) {
    expect(
      (await db`select has_function_privilege('service_role',${name},'EXECUTE') allowed`)[0]
        .allowed,
    ).toBe(true);
  }
  for (const name of [
    "contract_historical_evidence_diagnostic_before_hardening(uuid,uuid)",
    "hiring_contract_signature_context_before_attestation_hardening(uuid,uuid)",
    "signature_attestation_private.snapshot(uuid,uuid,timestamptz)",
  ]) {
    expect(
      (await db`select has_function_privilege('service_role',${name},'EXECUTE') allowed`)[0]
        .allowed,
    ).toBe(false);
  }
  await expect(
    db.begin(async (tx) => {
      await tx.unsafe("SET LOCAL ROLE service_role");
      return tx`select contract_historical_evidence_diagnostic(${W},${K})`;
    }),
  ).rejects.toMatchObject({ code: "42501" });
});

it.each([
  ["contracts", "public_token", "id"],
  ["contacts", "email", "first_name"],
  ["legal_entities", "nfse_settings", "cnpj"],
])(
  "scoped diagnostic works with production column ACLs while %s.%s stays private",
  async (table, privateColumn, visibleColumn) => {
    const privilege =
      await db`SELECT has_table_privilege('techerp_api_subject',${table},'SELECT') all_columns,
    has_column_privilege('techerp_api_subject',${table},${privateColumn},'SELECT') private_column,
    has_column_privilege('techerp_api_subject',${table},${visibleColumn},'SELECT') visible_column`;
    expect(privilege[0]).toMatchObject({
      all_columns: false,
      private_column: false,
      visible_column: true,
    });
    await expect(
      asUser(U_REVIEWER, (tx) => tx.unsafe("SELECT * FROM public." + table)),
    ).rejects.toMatchObject({ code: "42501" });
    const d = await diagnostic();
    expect(d.comparison.available).toBe(true);
    expect(d.contract_summary.total_value).toBe(18870);
  },
);

it("forward projection fixes the real SELECT-star failure without changing ACLs, source or a completed human joint decision", async () => {
  const fp = (await diagnostic()).current_fingerprint;
  const first = await asUser(
    U_SIGNER,
    (tx) =>
      tx`select contract_attest_historical_evidence(${W},${K},${E},${fp},'attested',${tx.json(FULL_CHECKLIST)},${JUSTIFICATION},true) id`,
  );
  await asUser(
    U_SIGNER_2,
    (tx) =>
      tx`select contract_attest_historical_evidence(${W},${K},${E},${fp},'attested',${tx.json(FULL_CHECKLIST)},${JUSTIFICATION},true)`,
  );
  const beforeRows =
    await db`select to_jsonb(a) row from contract_signature_attestations a where id=${first[0].id}`;
  const beforeSources = await db`select to_jsonb(c) row from contracts c where id=${K}`;
  const aclImage = async () =>
    (
      await db`select jsonb_build_object(
    'function',(select to_jsonb(p)-'prosrc' from pg_proc p where p.oid='signature_attestation_private.visible_snapshot(uuid,uuid,timestamptz)'::regprocedure),
    'tables',(select jsonb_agg(jsonb_build_object('name',c.relname,'acl',c.relacl,'owner',c.relowner,'rls',c.relrowsecurity,
      'columns',(select jsonb_agg(jsonb_build_array(a.attnum,a.attacl)order by a.attnum)from pg_attribute a where a.attrelid=c.oid and a.attnum>0))order by c.relname)
      from pg_class c where c.oid in('contracts'::regclass,'contacts'::regclass,'legal_entities'::regclass)),
    'subject',(select to_jsonb(r)from pg_roles r where r.rolname='techerp_api_subject'),
    'rolePermissions',(select jsonb_agg(to_jsonb(o)order by o.role_id,o.permission_key)from job_role_permission_overrides o)
  ) image`
    )[0].image;
  const beforeAcl = await aclImage();
  try {
    await db.unsafe(
      sourceFunction(
        "drizzle/migrations/0513_contract_signature_attestation_hardening.sql",
        "signature_attestation_private.visible_snapshot",
      ).replace("CREATE FUNCTION", "CREATE OR REPLACE FUNCTION"),
    );
    await expect(diagnostic()).rejects.toThrow("permission denied for table contracts");
  } finally {
    await db.unsafe(
      readFileSync("drizzle/migrations/0514_signature_snapshot_column_read.sql", "utf8"),
    );
  }
  const after = await diagnostic();
  expect(after.comparison.available).toBe(true);
  expect(after.journey_reason).toBeNull();
  expect(after.current_fingerprint).toBe(fp);
  expect(after.candidates[0].attestations.find((a) => a.id === first[0].id)).toMatchObject({
    effective: true,
  });
  expect(
    await db`select to_jsonb(a) row from contract_signature_attestations a where id=${first[0].id}`,
  ).toEqual(beforeRows);
  expect(await db`select to_jsonb(c) row from contracts c where id=${K}`).toEqual(beforeSources);
  expect(await aclImage()).toEqual(beforeAcl);
});
