import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import postgres from "postgres";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";

// Disposable local PostgreSQL only; never uses application database credentials.
const container = "techerp-journey-signature-" + randomUUID();
const W = "aaaaaaaa-0000-4000-8000-000000000001";
const B = "aaaaaaaa-0000-4000-8000-000000000002";
const U = "bbbbbbbb-0000-4000-8000-000000000001";
const C = "cccccccc-0000-4000-8000-000000000001";
const L = "dddddddd-0000-4000-8000-000000000001";
const D = "eeeeeeee-0000-4000-8000-000000000001";
const K = "ffffffff-0000-4000-8000-000000000001";
const P = "ffffffff-0000-4000-8000-000000000002";
let db: ReturnType<typeof postgres>;
let started = false;
let endpoint = "";
let localSocket = "";
const localDatabase = "journey_" + randomUUID().replaceAll("-", "");
function docker(...args: string[]) {
  return execFileSync("docker", ["--host", endpoint, ...args], {
    encoding: "utf8",
    timeout: 90000,
  }).trim();
}
function sqlFunction(file: string, name: string) {
  const source = readFileSync(file, "utf8");
  const start = source.indexOf(`CREATE OR REPLACE FUNCTION public.${name}(`);
  if (start < 0) throw new Error("Missing production function " + name);
  const tail = source.slice(start);
  const end = tail.indexOf("END $$;");
  if (end < 0) throw new Error("Missing function end " + name);
  return tail.slice(0, end + "END $$;".length);
}
beforeAll(async () => {
  const socket = process.env["TECHERP_TEST_PG_SOCKET"];
  if (socket) {
    if (!/^\/tmp\/techerp-journey-test-[a-zA-Z0-9_-]+$/.test(socket))
      throw new Error("Only disposable test sockets allowed");
    localSocket = socket;
    const admin = postgres({ host: socket, username: "postgres", database: "postgres", max: 1 });
    await admin.unsafe('CREATE DATABASE "' + localDatabase + '"');
    await admin.end();
    db = postgres({
      host: socket,
      username: "postgres",
      database: localDatabase,
      max: 1,
      onnotice: () => {},
    });
  } else {
    endpoint = execFileSync(
      "docker",
      ["context", "inspect", "--format", "{{.Endpoints.docker.Host}}"],
      { encoding: "utf8" },
    ).trim();
    if (!endpoint.startsWith("unix://")) throw new Error("Only local disposable Docker allowed");
    const password = randomUUID();
    docker(
      "run",
      "--rm",
      "-d",
      "--name",
      container,
      "-e",
      "POSTGRES_PASSWORD=" + password,
      "-p",
      "127.0.0.1::5432",
      "postgres@sha256:266d3c257594e195b309ae9d1805e54c788f1d7b375f56bf6c367aac6c917e7b",
    );
    started = true;
    const port = docker("port", container, "5432/tcp");
    if (!/^127\.0\.0\.1:\d+$/.test(port)) throw new Error("Invalid test binding");
    db = postgres({
      host: "127.0.0.1",
      port: Number(port.split(":")[1]),
      username: "postgres",
      database: "postgres",
      password,
      max: 1,
      onnotice: () => {},
    });
  }
  for (let i = 0; i < 100; i++) {
    try {
      await db`select 1`;
      break;
    } catch {
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  await db.unsafe(`
    DO $$ BEGIN CREATE ROLE anon; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
    DO $$ BEGIN CREATE ROLE authenticated; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
    DO $$ BEGIN CREATE ROLE service_role; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
    CREATE SCHEMA auth; CREATE SCHEMA storage; CREATE SCHEMA extensions;
    CREATE EXTENSION pgcrypto WITH SCHEMA extensions;
    CREATE TABLE profiles(id uuid,active_workspace_id uuid);
    CREATE TABLE workspace_members(workspace_id uuid,user_id uuid,status text);
    CREATE TABLE grants(user_id uuid,key text,effect text);
    CREATE TABLE contracts(id uuid,workspace_id uuid,role text,document_kind text,parent_contract_id uuid,hiring_request_origin uuid,deal_id uuid,counterparty_company_id uuid,contracting_legal_entity_id uuid,status text,starts_at date,ends_at date,body_html text);
    CREATE TABLE companies(id uuid,workspace_id uuid,deleted_at timestamptz);
    CREATE TABLE legal_entities(id uuid,workspace_id uuid,active boolean,cnpj text,name text);
    CREATE TABLE deals(id uuid,workspace_id uuid,company_id uuid,deleted_at timestamptz);
    CREATE TABLE hiring_commercial_contracts(contract_id uuid,workspace_id uuid);
    CREATE TABLE hiring_contract_evidence(id uuid,contract_id uuid,workspace_id uuid,kind text,revoked_at timestamptz,contract_hash text,recorded_at timestamptz,file_path text,file_hash text,document_id uuid,document_hash text,customer_signer_id uuid,issuer_signer_id uuid,signed_on date,reference text,note text,revocation_reason text);
    CREATE TABLE storage.objects(bucket_id text,name text,user_metadata jsonb);
    CREATE TABLE esign_documents(id uuid,workspace_id uuid,status text,sealed_at timestamptz,completed_at timestamptz,content_hash text,body text,expires_at timestamptz);
    CREATE TABLE esign_signers(id uuid,document_id uuid,workspace_id uuid,status text,signed_at timestamptz);
    CREATE TABLE ats_offers(esign_document_id uuid);
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.uid',true),'')::uuid $$;
    CREATE FUNCTION is_workspace_member(w uuid,u uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT EXISTS(SELECT 1 FROM workspace_members WHERE workspace_id=w AND user_id=u AND status='active') $$;
    CREATE FUNCTION user_has_permission(u uuid,w uuid,k text) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT EXISTS(SELECT 1 FROM grants WHERE user_id=u AND key=k AND effect='grant') AND NOT EXISTS(SELECT 1 FROM grants WHERE user_id=u AND key=k AND effect='deny') $$;
    CREATE FUNCTION is_read_only_view() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
    CREATE FUNCTION work_record_access(r text,i uuid,a text) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT user_has_permission(auth.uid(),null,'techcontracts.contracts.view.workspace') $$;
    CREATE FUNCTION hiring_formalization_valid(i uuid) RETURNS boolean LANGUAGE sql AS $$ SELECT false $$;
    CREATE FUNCTION hiring_formalization_signed(w uuid,i uuid) RETURNS boolean LANGUAGE sql AS $$ SELECT false $$;
    CREATE FUNCTION hiring_contract_fingerprint(k uuid) RETURNS text LANGUAGE sql STABLE AS $$ SELECT encode(extensions.digest(convert_to(body_html,'UTF8'),'sha256'),'hex') FROM contracts WHERE id=k $$;
    CREATE FUNCTION hiring_contract_signature_reason(k uuid,w uuid,d uuid) RETURNS text LANGUAGE sql STABLE AS $$ SELECT CASE WHEN document_kind='amendment' THEN 'Use o contrato principal de prestação ao cliente.' ELSE 'Validador principal preservado' END FROM contracts WHERE id=k $$;
  `);
  await db.unsafe(
    sqlFunction("drizzle/migrations/0309_hiring_signature_evidence.sql", "hiring_signature_access"),
  );
  await db.unsafe(
    readFileSync("drizzle/migrations/0506_deal_amendment_signature_journey.sql", "utf8"),
  );
}, 120000);
afterAll(async () => {
  if (db) await db.end();
  if (localSocket) {
    const admin = postgres({
      host: localSocket,
      username: "postgres",
      database: "postgres",
      max: 1,
    });
    await admin.unsafe('DROP DATABASE IF EXISTS "' + localDatabase + '"');
    await admin.end();
  }
  if (started) docker("rm", "-f", container);
});
beforeEach(async () => {
  await db.unsafe(
    "TRUNCATE profiles,workspace_members,grants,contracts,companies,legal_entities,deals,hiring_contract_evidence,storage.objects,esign_documents,esign_signers",
  );
  await db`select set_config('request.uid',${U},false)`;
  await db`insert into profiles values(${U},${W})`;
  await db`insert into workspace_members values(${W},${U},'active')`;
  for (const key of [
    "techcontracts.signature_evidence.view.workspace",
    "techcontracts.contracts.view.workspace",
  ])
    await db`insert into grants values(${U},${key},'grant')`;
  await db`insert into companies values(${C},${W},null)`;
  await db`insert into legal_entities values(${L},${W},true,'12345678901234','Fixture')`;
  await db`insert into deals values(${D},${W},${C},null)`;
  await db`insert into contracts values(${K},${W},'provider','amendment',null,null,${D},${C},${L},'active',current_date,current_date+30,'Version signed')`;
  await db`insert into hiring_contract_evidence(id,contract_id,workspace_id,kind,contract_hash,recorded_at,file_path,file_hash) values(${randomUUID()},${K},${W},'external',hiring_contract_fingerprint(${K}),now(),'fixture.pdf','file-hash')`;
  await db`insert into storage.objects values('contract-signature-evidence','fixture.pdf','{"sha256":"file-hash"}')`;
});
async function reason() {
  const rows = await db`select deal_contract_signature_reason(${K},${W},${D}) reason`;
  return rows[0]?.["reason"];
}
it("amendment signature allows authorized active member", async () => {
  expect(await reason()).toBeNull();
});
it("amendment signature rejects missing permission", async () => {
  await db`delete from grants where key='techcontracts.signature_evidence.view.workspace'`;
  await expect(reason()).rejects.toThrow("Sem acesso");
});
it("amendment signature rejects explicit deny", async () => {
  await db`insert into grants values(${U},'techcontracts.signature_evidence.view.workspace','deny')`;
  await expect(reason()).rejects.toThrow("Sem acesso");
});
it("amendment signature rejects foreign workspace", async () => {
  await db`update profiles set active_workspace_id=${B}`;
  await expect(reason()).rejects.toThrow("Sem acesso");
});
it("amendment signature rejects inactive member", async () => {
  await db`update workspace_members set status='inactive'`;
  await expect(reason()).rejects.toThrow("Sem acesso");
});
it("amendment signature rejects missing contract read permission", async () => {
  await db`delete from grants where key='techcontracts.contracts.view.workspace'`;
  await expect(reason()).rejects.toThrow("Sem acesso");
});
it("private commercial validator cannot be called directly by API role", async () => {
  await expect(
    db.begin(async (tx) => {
      await tx.unsafe("SET LOCAL ROLE authenticated");
      await tx`select deal_contract_signature_reason(${K},${W},${D})`;
    }),
  ).rejects.toThrow("permission denied");
});
it("active amendment without evidence stays pending", async () => {
  await db`delete from hiring_contract_evidence where contract_id=${K}`;
  expect(await reason()).toContain("ausente");
});
it("revoked amendment evidence stays pending", async () => {
  await db`update hiring_contract_evidence set revoked_at=now()`;
  expect(await reason()).toContain("revogada");
});
it("changed amendment version stays pending", async () => {
  await db`update contracts set body_html='Changed version' where id=${K}`;
  expect(await reason()).toContain("alterada");
});
it("missing signed PDF stays pending", async () => {
  await db`delete from storage.objects where name='fixture.pdf'`;
  expect(await reason()).toContain("ausente");
});
it("inactive amendment stays pending", async () => {
  await db`update contracts set status='ended' where id=${K}`;
  expect(await reason()).toContain("Ative");
});
it("amendment from a different deal stays pending", async () => {
  await db`update contracts set deal_id=null where id=${K}`;
  expect(await reason()).toContain("vínculo explícito");
});
it("linked active main contract permits the signed amendment", async () => {
  await db`insert into contracts select ${P},workspace_id,role,'main',null,null,null,counterparty_company_id,contracting_legal_entity_id,status,starts_at,ends_at,body_html from contracts where id=${K}`;
  await db`update contracts set parent_contract_id=${P} where id=${K}`;
  expect(await reason()).toBeNull();
});
it("missing linked main contract blocks the amendment", async () => {
  await db`update contracts set parent_contract_id=${P} where id=${K}`;
  expect(await reason()).toContain("principal ativo");
});
for (const [name, column, value] of [
  ["inactive", "status", "ended"],
  ["foreign workspace", "workspace_id", B],
  ["different customer", "counterparty_company_id", B],
  ["different WK entity", "contracting_legal_entity_id", B],
] as const) {
  it("linked main contract with " + name + " blocks the amendment", async () => {
    await db`insert into contracts select ${P},workspace_id,role,'main',null,null,null,counterparty_company_id,contracting_legal_entity_id,status,starts_at,ends_at,body_html from contracts where id=${K}`;
    await db`update contracts set ${db({ [column]: value })} where id=${P}`;
    await db`update contracts set parent_contract_id=${P} where id=${K}`;
    expect(await reason()).toContain("principal ativo");
  });
}
async function nativeEvidence() {
  const document = randomUUID(),
    customer = randomUUID(),
    issuer = randomUUID();
  await db`delete from hiring_contract_evidence where contract_id=${K}`;
  await db`insert into esign_documents values(${document},${W},'completed',now(),now(),encode(extensions.digest(convert_to('Signed native body','UTF8'),'sha256'),'hex'),'Signed native body',now()+interval '1 day')`;
  await db`insert into esign_signers values(${customer},${document},${W},'signed',now()),(${issuer},${document},${W},'signed',now())`;
  await db`insert into hiring_contract_evidence(id,contract_id,workspace_id,kind,contract_hash,recorded_at,document_id,document_hash,customer_signer_id,issuer_signer_id) select ${randomUUID()},${K},${W},'native',hiring_contract_fingerprint(${K}),now(),${document},content_hash,${customer},${issuer} from esign_documents where id=${document}`;
  return { document, issuer };
}
it("fully signed sealed native amendment advances", async () => {
  await nativeEvidence();
  expect(await reason()).toBeNull();
});
it("partially signed native amendment stays pending", async () => {
  const { issuer } = await nativeEvidence();
  await db`update esign_signers set status='pending',signed_at=null where id=${issuer}`;
  expect(await reason()).toContain("incompleta");
});
it("altered native signed body stays pending", async () => {
  const { document } = await nativeEvidence();
  await db`update esign_documents set body='Changed native body' where id=${document}`;
  expect(await reason()).toContain("alterada");
});
it("commercial signature does not replace recruitment validation", async () => {
  const rows = await db`select hiring_contract_signature_context(${W},${K}) context`;
  const context = rows[0]?.["context"];
  expect(context.journey_reason).toBeNull();
  expect(context.reason).toBe("Use o contrato principal de prestação ao cliente.");
});
