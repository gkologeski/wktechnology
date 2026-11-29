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
const container = "techerp-standalone-ci-" + randomUUID();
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
beforeAll(async () => {
  if (native) {
    temporary = mkdtempSync(join(tmpdir(), "techerp-standalone-pg-"));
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
    ["0031_workspace_members_status_inactive.sql", "is_workspace_member"],
    ["0127_rbac_wk_vis_local_per_role.sql", "user_effective_permissions"],
    ["0120_activities_team_scope_active_membership.sql", "my_team_member_pairs"],
    ["0046_view_as_role_only_readonly.sql", "is_read_only_view"],
    ["0216_work_core_prepare.sql", "work_access_context"],
    ["0218_order3_completion_prepare.sql", "work_action_prefix"],
    ["0218_order3_completion_prepare.sql", "work_context_access"],
    ["0216_work_core_prepare.sql", "work_record_access"],
    ["0216_work_core_prepare.sql", "work_time_project_reference_allowed"],
    ["0222_order4_sales_prepare.sql", "sales_access_context"],
    ["0222_order4_sales_prepare.sql", "sales_context_access"],
    ["0222_order4_sales_prepare.sql", "sales_record_context_access"],
  ])
    await db.unsafe(sourceFunction("drizzle/migrations/" + file, name));
  await db.unsafe(
    sourceFunction(
      "supabase/migrations/20260702201807_dbc392d9-6c74-4c4e-a34f-e3949206f95f.sql",
      "user_has_permission",
    ),
  );
  await db.unsafe(readFileSync("tests/fixtures/contract-proposal.sql", "utf8"));
  await db.unsafe(`
    CREATE SCHEMA extensions; CREATE EXTENSION pgcrypto SCHEMA extensions; GRANT USAGE ON SCHEMA extensions TO authenticated,service_role;
    INSERT INTO sales_resource_catalog(table_name,resource,responsibles,shared,id_column) VALUES('proposals','techsales.proposals',ARRAY['assigned_to','owner_id'],false,'id');
    ALTER TABLE workspaces ADD COLUMN name text;
    CREATE TABLE quotes(id uuid PRIMARY KEY,workspace_id uuid,owner_id uuid,assigned_to uuid,status text);
    ALTER TABLE proposals ALTER COLUMN id SET DEFAULT gen_random_uuid();
    ALTER TABLE proposals ADD COLUMN variables jsonb NOT NULL DEFAULT '{}',ADD COLUMN legal_entity_id uuid,ADD COLUMN expires_at timestamptz;
    ALTER TABLE proposals ALTER COLUMN status SET DEFAULT 'draft';ALTER TABLE proposals ALTER COLUMN locked SET DEFAULT false;ALTER TABLE proposals ALTER COLUMN version SET DEFAULT 1;
    ALTER TABLE deals ADD COLUMN deleted_at timestamptz,ADD COLUMN company_id uuid,ADD COLUMN pipeline_id uuid,ADD COLUMN stage text,ADD COLUMN stage_substatus_id uuid,ADD COLUMN legal_entity_id uuid;
    ALTER TABLE deal_line_items ADD COLUMN created_at timestamptz DEFAULT now();
    ALTER TABLE contracts ALTER COLUMN id SET DEFAULT gen_random_uuid();
    ALTER TABLE contracts ADD COLUMN role text DEFAULT 'provider',ADD COLUMN document_kind text DEFAULT 'main',ADD COLUMN title text,ADD COLUMN body_html text,ADD COLUMN contracting_legal_entity_id uuid,ADD COLUMN legal_entity_id uuid,ADD COLUMN total_value numeric(14,2),ADD COLUMN currency text DEFAULT 'BRL',ADD COLUMN payment_method text,ADD COLUMN payment_terms jsonb,ADD COLUMN starts_at date,ADD COLUMN ends_at date,ADD COLUMN number text,ADD COLUMN hiring_request_origin uuid,ADD COLUMN created_at timestamptz DEFAULT now(),ADD COLUMN updated_at timestamptz DEFAULT now(),ADD COLUMN public_token text;
    ALTER TABLE contracts ALTER COLUMN status SET DEFAULT 'draft';
    CREATE TABLE contract_templates(id uuid PRIMARY KEY,workspace_id uuid,name text,role text,body_html text,defaults jsonb DEFAULT '{}',service_type text,status text,is_default boolean DEFAULT false);
    CREATE TABLE contract_template_services(workspace_id uuid,template_id uuid,service_catalog_id uuid);
    CREATE TABLE pipeline_stage_substatuses(id uuid,workspace_id uuid,stage_value text,pipeline_id uuid,name text,is_active boolean,position integer);
    CREATE TABLE notifications(owner_id uuid,user_id uuid,workspace_id uuid,type text,title text,body text,link text,entity text,entity_id uuid,dedupe_key text UNIQUE);
    CREATE TABLE hiring_preparation_requests(id uuid PRIMARY KEY,workspace_id uuid,legal_entity_id uuid,company_id uuid,contact_id uuid);
    CREATE TABLE hiring_formalizations(request_id uuid,workspace_id uuid,draft_id uuid,contract_id uuid);
    CREATE TYPE contract_approval_stage AS ENUM('purchasing','legal','finance');CREATE TYPE contract_approval_status AS ENUM('pending','approved','rejected');
    CREATE TABLE contract_approvals(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),workspace_id uuid,owner_id uuid,contract_id uuid,stage contract_approval_stage,sort_order int,status contract_approval_status,generation uuid,assigned_to uuid,superseded_at timestamptz,approver_id uuid,comment text,decided_at timestamptz,decided_by uuid);
    CREATE TABLE contract_events(workspace_id uuid,contract_id uuid,actor_id uuid,event_type text,payload jsonb);
    CREATE TABLE activities(id uuid PRIMARY KEY,workspace_id uuid,owner_id uuid,assigned_to uuid,created_by uuid,type text,subject text,body text,due_date timestamptz,completed boolean,task_status text,task_priority text,related_deal_id uuid,deleted_at timestamptz,remind_before_minutes int,reminder_sent_at timestamptz,wa_reminders_disabled boolean,external_ids jsonb);
    CREATE TABLE esign_documents(id uuid PRIMARY KEY,workspace_id uuid,status text);
    CREATE TABLE esign_signers(id uuid PRIMARY KEY,workspace_id uuid,document_id uuid,status text);
    CREATE TABLE hiring_contract_evidence(id uuid,workspace_id uuid,contract_id uuid,kind text,document_id uuid,revoked_at timestamptz,contract_hash text);
    CREATE TABLE contract_esign_deliveries(id uuid,workspace_id uuid,document_id uuid,signer_id uuid,status text);
    CREATE TABLE contract_forsign_operations(id uuid,workspace_id uuid,contract_id uuid,contract_hash text,operation_id bigint,status text);
    CREATE FUNCTION public.contract_legacy_validated(uuid,uuid) RETURNS boolean LANGUAGE sql AS $$SELECT false$$;
    CREATE FUNCTION public.hiring_contract_fingerprint(uuid) RETURNS text LANGUAGE sql AS $$SELECT ''::text$$;
    GRANT SELECT,INSERT,UPDATE ON proposals TO authenticated;GRANT SELECT ON deals,companies,contract_templates,legal_entities TO authenticated;
    CREATE POLICY proposal_view ON proposals FOR SELECT TO authenticated USING(sales_context_access((SELECT work_access_context()),workspace_id,'techsales.proposals','view',ARRAY[coalesce(assigned_to,owner_id)]));
    CREATE POLICY proposal_create ON proposals FOR INSERT TO authenticated WITH CHECK(sales_context_access((SELECT work_access_context()),workspace_id,'techsales.proposals','create',ARRAY[coalesce(assigned_to,owner_id)]));
    CREATE POLICY proposal_update ON proposals FOR UPDATE TO authenticated USING(sales_context_access((SELECT work_access_context()),workspace_id,'techsales.proposals','update',ARRAY[coalesce(assigned_to,owner_id)]));
  `);
  const salesSource = readFileSync("drizzle/migrations/0222_order4_sales_prepare.sql", "utf8"),
    tail = salesSource.slice(
      salesSource.lastIndexOf("CREATE OR REPLACE FUNCTION public.sales_record_access("),
    );
  await db.unsafe(tail.slice(0, tail.indexOf("END $$;") + 7));
  await db.unsafe(readFileSync("drizzle/migrations/0334_contract_accepted_proposal.sql", "utf8"));
  await db.unsafe(readFileSync("drizzle/migrations/0312_contract_draft_legal_review.sql", "utf8"));
  await db.unsafe(
    readFileSync("drizzle/migrations/0313_contract_draft_client_acceptance.sql", "utf8"),
  );
  await db.unsafe(readFileSync("drizzle/migrations/0356_deal_contracting_journey.sql", "utf8"));
  await db.unsafe(
    `ALTER TABLE contract_drafts ADD COLUMN hiring_request_origin uuid,ADD COLUMN legal_entity_id uuid;`,
  );
  await db.unsafe(readFileSync("drizzle/migrations/0362_contract_handoffs.sql", "utf8"));
  await db.unsafe(
    sourceFunction(
      "drizzle/migrations/0471_contract_draft_open_and_proposal_entity_guard.sql",
      "sales_proposal_guard",
    ),
  );
  await db.unsafe(
    `CREATE TRIGGER sales_proposal_guard BEFORE INSERT OR UPDATE ON proposals FOR EACH ROW EXECUTE FUNCTION sales_proposal_guard();`,
  );
  for (const [file, name] of [
    ["0219_order3_completion_activate.sql", "contract_process_guard"],
    ["0217_work_core_activate.sql", "work_core_guard"],
    ["0316_cnpj_operational_linkage_and_summary.sql", "record_legal_entity_guard"],
  ])
    await db.unsafe(sourceFunction("drizzle/migrations/" + file, name));
  await db.unsafe(`CREATE TRIGGER zzz_work_core_guard BEFORE INSERT OR UPDATE OR DELETE ON contracts FOR EACH ROW EXECUTE FUNCTION work_core_guard();
    CREATE TRIGGER zzzz_contract_process_guard BEFORE INSERT OR UPDATE ON contracts FOR EACH ROW EXECUTE FUNCTION contract_process_guard();
    CREATE TRIGGER cnpj_active_legal_entity_id BEFORE INSERT OR UPDATE OF legal_entity_id,workspace_id ON contract_drafts FOR EACH ROW EXECUTE FUNCTION record_legal_entity_guard('legal_entity_id');
    CREATE TRIGGER cnpj_active_contracting_legal_entity_id BEFORE INSERT OR UPDATE OF contracting_legal_entity_id,workspace_id ON contracts FOR EACH ROW EXECUTE FUNCTION record_legal_entity_guard('contracting_legal_entity_id');
    CREATE TRIGGER cnpj_active_legal_entity_id BEFORE INSERT OR UPDATE OF legal_entity_id,workspace_id ON contracts FOR EACH ROW EXECUTE FUNCTION record_legal_entity_guard('legal_entity_id');`);
  await db.unsafe(readFileSync("drizzle/migrations/0498_standalone_sales_documents.sql", "utf8"));
  await db`insert into workspaces(id) values(${W}),(${B})`;
  await db`insert into legal_entities(id,workspace_id,created_by,is_default,active) values(${IDs[2]},${W},${U},true,true)`;
  await db`insert into profiles(id,active_workspace_id,full_name) values(${U},${W},'Responsável de teste'),(${O},${W},'Jurídico de teste')`;
  await db`insert into workspace_members(workspace_id,user_id) values(${W},${U}),(${W},${O})`;
  await db`insert into job_roles(id,workspace_id) values(${R},${W})`;
  await db`insert into user_job_roles(role_id,user_id,workspace_id,owner_id) values(${R},${U},${W},${U}),(${R},${O},${W},${O})`;
  await db`insert into deals(id,workspace_id,owner_id) values(${IDs[0]},${W},${U}),(${IDs[1]},${B},${U})`;
  await db`insert into quotes(id,workspace_id,owner_id,status) values(${IDs[1]},${W},${U},'accepted')`;
  await db`insert into contract_draft_approvers(workspace_id,user_id,created_by) values(${W},${O},${U})`;
  await db`insert into contract_templates(id,workspace_id,role,name,status,is_default,body_html) values(${IDs[1]},${W},'client','Compra confidencial','active',true,'<p>Dados exclusivos da prestadora</p>')`;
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

const SPECIAL = [
  "techsales.proposals.create_without_quote.workspace",
  "techcontracts.contract_drafts.create_without_proposal.workspace",
  "techcontracts.contracts.create_without_origin.workspace",
];
const NORMAL = [
  "techsales.deals.view.workspace",
  "techsales.companies.view.workspace",
  "techsales.proposals.create.workspace",
  "techsales.proposals.update.workspace",
  "techsales.proposals.view.workspace",
  "techcontracts.contracts.create.workspace",
  "techcontracts.contracts.view.workspace",
  "techcontracts.contracts.update.workspace",
  "techcontracts.contracts.assign.workspace",
  "techcontracts.contract_drafts.create.workspace",
  "techcontracts.contract_drafts.view.workspace",
  "techcontracts.contract_drafts.approve.workspace",
  "techsales.tasks.create.workspace",
  "techsales.tasks.assign.workspace",
  "techsales.tasks.view.workspace",
  "techsales.tasks.update.workspace",
  "techcontracts.handoffs.manage.workspace",
  "techcontracts.approvals.manage.workspace",
  "techcontracts.approvals.approve.workspace",
];
type Options = {
  missing?: boolean;
  deny?: boolean;
  inactive?: boolean;
  foreign?: boolean;
  readOnly?: boolean;
};
async function subject(fn: (tx: postgres.TransactionSql) => Promise<void>, options: Options = {}) {
  const rollback = new Error("rollback");
  try {
    await db.begin(async (tx) => {
      await tx`update profiles set active_workspace_id=${options.foreign ? B : W} where id=${U}`;
      if (options.inactive)
        await tx`update workspace_members set status='inactive' where workspace_id=${W} and user_id=${U}`;
      for (const key of [...NORMAL, ...(options.missing ? [] : SPECIAL)])
        await tx`insert into job_role_permission_overrides(workspace_id,role_id,permission_key,effect) values(${W},${R},${key},${options.deny && SPECIAL.includes(key) ? "deny" : "grant"})`;
      await tx`select set_config('request.jwt.claims',${JSON.stringify({ sub: U, role: "authenticated" })},true)`;
      if (options.readOnly) {
        await tx`insert into view_as_sessions(session_id,mode) values('90000000-0000-4000-8000-000000000001','role')`;
        await tx`select set_config('request.jwt.claims',${JSON.stringify({ sub: U, role: "authenticated", session_id: "90000000-0000-4000-8000-000000000001" })},true)`;
      }
      await tx.unsafe("SET LOCAL ROLE authenticated");
      await fn(tx);
      throw rollback;
    });
  } catch (error) {
    if (error !== rollback) throw error;
  }
}
async function proposal(
  tx: postgres.TransactionSql,
  marker: unknown = { reason: "Necessidade comercial devidamente registrada" },
) {
  const [row] =
    await tx`insert into proposals(workspace_id,owner_id,deal_id,title,body,variables) values(${W},${U},${IDs[0]},'Proposta avulsa','Escopo de venda',${tx.json({ __standalone_entry: marker } as never)}) returning id,variables,status,locked`;
  return row;
}
async function draft(tx: postgres.TransactionSql) {
  const [row] =
    await tx`select sales_standalone_draft_prepare(${IDs[0]},'Minuta solicitada pelo cliente sem proposta','Minuta avulsa','<p>Condições da venda conferidas para revisão jurídica e aceite do cliente.</p>',null) result`;
  return row.result as { draft_id: string; created: boolean };
}
async function contract(
  tx: postgres.TransactionSql,
  metadata: Record<string, unknown> = {
    __standalone_entry: { reason: "Contrato de venda negociado sem documentos anteriores" },
  },
) {
  const [row] =
    await tx`insert into contracts(workspace_id,owner_id,deal_id,title,role,document_kind,status,metadata) values(${W},${U},${IDs[0]},'Contrato avulso','provider','main','draft',${tx.json(metadata as never)}) returning id,metadata,status`;
  return row;
}

it("standalone SQL allows an authorized active member", async () => {
  await subject(async (tx) => {
    const p = await proposal(tx),
      d = await draft(tx),
      c = await contract(tx);
    expect(p.variables).not.toHaveProperty("__standalone_entry");
    expect(c.metadata).not.toHaveProperty("__standalone_entry");
    expect(p.status).toBe("draft");
    expect(p.locked).toBe(false);
    expect(c.status).toBe("draft");
    for (const [kind, id] of [
      ["proposal", p.id],
      ["draft", d.draft_id],
      ["contract", c.id],
    ]) {
      const [row] = await tx`select sales_document_entry_get(${kind},${id}) result`;
      expect(row.result.actor_id).toBe(U);
      expect(row.result.reason.length).toBeGreaterThanOrEqual(10);
      expect(row.result.skipped_steps.length).toBeGreaterThan(0);
    }
    const [row] =
      await tx`select status,proposal_id,template_id,prepared_terms,decided_at,client_decided_at from contract_drafts where id=${d.draft_id}`;
    expect(row).toMatchObject({
      status: "pending_legal",
      proposal_id: null,
      template_id: null,
      prepared_terms: {},
      decided_at: null,
      client_decided_at: null,
    });
  });
});
it("standalone SQL rejects missing permission", async () => {
  for (const create of [proposal, draft, contract])
    await expect(
      subject(
        async (tx) => {
          await create(tx);
        },
        { missing: true },
      ),
    ).rejects.toThrow();
});
it("standalone SQL respects explicit deny", async () => {
  for (const create of [proposal, draft, contract])
    await expect(
      subject(
        async (tx) => {
          await create(tx);
        },
        { deny: true },
      ),
    ).rejects.toThrow();
});
it("standalone SQL isolates foreign workspace", async () => {
  for (const create of [proposal, draft, contract])
    await expect(
      subject(
        async (tx) => {
          await create(tx);
        },
        { foreign: true },
      ),
    ).rejects.toThrow();
});
it("standalone SQL rejects inactive membership", async () => {
  for (const create of [proposal, draft, contract])
    await expect(
      subject(
        async (tx) => {
          await create(tx);
        },
        { inactive: true },
      ),
    ).rejects.toThrow();
});
it("standalone SQL rejects read-only sessions", async () => {
  for (const create of [proposal, draft, contract])
    await expect(
      subject(
        async (tx) => {
          await create(tx);
        },
        { readOnly: true },
      ),
    ).rejects.toThrow();
});
it("standalone SQL validates reasons and rejects forged actor or skipped stages", async () => {
  for (const marker of [
    { reason: "curto" },
    { reason: "Motivo com dados inventados", actor_id: O },
    { reason: "Motivo com etapas inventadas", skipped_steps: ["approved"] },
  ])
    await expect(
      subject(async (tx) => {
        await proposal(tx, marker);
      }),
    ).rejects.toThrow();
  await expect(
    subject(async (tx) => {
      await tx`insert into proposals(workspace_id,owner_id,deal_id,title) values(${W},${U},${IDs[0]},'Sem motivo')`;
    }),
  ).rejects.toThrow();
});
it("standalone SQL keeps provenance private and rolls back a failed document atomically", async () => {
  const id = randomUUID();
  await expect(
    subject(async (tx) => {
      await tx`insert into proposals(id,workspace_id,owner_id,title,status,locked,variables) values(${id},${W},${U},'Não pode nascer aceita','accepted',true,${tx.json({ __standalone_entry: { reason: "Exceção sem aprovação falsa" } })})`;
    }),
  ).rejects.toThrow();
  expect(
    (
      await db`select count(*)::int n from sales_private.document_standalone_entries where document_id=${id}`
    )[0].n,
  ).toBe(0);
  await expect(
    subject(async (tx) => {
      await tx`select * from sales_private.document_standalone_entries`;
    }),
  ).rejects.toThrow();
  await expect(
    subject(async (tx) => {
      await tx`insert into sales_private.document_standalone_entries(kind,document_id,workspace_id,actor_id,reason,skipped_steps) values('contract',${id},${W},${U},'Proveniência inventada',array['draft'])`;
    }),
  ).rejects.toThrow();
  await expect(
    subject(async (tx) => {
      await contract(tx, {
        __standalone_entry: { reason: "Contrato sem aceite artificial" },
        accepted_contract_draft: { id: randomUUID() },
      });
    }),
  ).rejects.toThrow();
});
it("standalone SQL cannot fabricate historical origins or approval snapshots", async () => {
  await subject(async (tx) => {
    const p = await proposal(tx);
    await expect(
      tx.savepoint(async (sp) => {
        await sp`update proposals set variables=${sp.json({ __standalone_entry: { reason: "Motivo histórico inventado" } })} where id=${p.id}`;
      }),
    ).rejects.toThrow();
  });
  await expect(
    subject(async (tx) => {
      await contract(tx, { accepted_contract_draft: { id: randomUUID() } });
    }),
  ).rejects.toThrow();
});
it("standalone SQL does not add exceptions to purchase or amendment flows", async () => {
  await subject(async (tx) => {
    for (const [role, kind] of [
      ["client", "main"],
      ["provider", "amendment"],
    ]) {
      const [row] =
        await tx`insert into contracts(workspace_id,owner_id,title,role,document_kind,status,metadata) values(${W},${U},'Fluxo próprio',${role},${kind},'draft','{}') returning id`;
      expect(
        (await tx`select sales_document_entry_get('contract',${row.id}) result`)[0].result,
      ).toBeNull();
    }
  });
  await expect(
    subject(async (tx) => {
      await tx`insert into contracts(workspace_id,owner_id,title,role,document_kind,status,metadata) values(${W},${U},'Compra','client','main','draft',${tx.json({ __standalone_entry: { reason: "Tentativa de usar venda na compra" } })})`;
    }),
  ).rejects.toThrow();
});
it("standalone SQL requires real legal review and client acceptance before draft conversion", async () => {
  await subject(async (tx) => {
    const d = await draft(tx);
    await expect(
      tx.savepoint(async (sp) => {
        await sp`select sales_standalone_contract_from_draft(${d.draft_id},'Converter minuta ainda pendente','{}')`;
      }),
    ).rejects.toThrow();
    const [row] =
      await tx`select status,decided_at,client_decided_at from contract_drafts where id=${d.draft_id}`;
    expect(row).toMatchObject({
      status: "pending_legal",
      decided_at: null,
      client_decided_at: null,
    });
  });
});
it("standalone SQL preserves accepted draft text and real Legal/Finance handoffs without fake proposal", async () => {
  await subject(async (tx) => {
    await tx.unsafe("RESET ROLE");
    await tx`update workspace_members set role='admin' where workspace_id=${W} and user_id=${U}`;
    await tx`insert into contract_handoff_settings(workspace_id,enabled,legal_user_id,finance_user_id,signature_user_id,operator_user_id,escalation_user_id) values(${W},true,${O},${U},${U},${U},${U})`;
    await tx.unsafe("SET LOCAL ROLE authenticated");
    const d = await draft(tx);
    await tx.unsafe("RESET ROLE");
    expect(
      (
        await tx`select draft_id,proposal_id from contract_handoffs where step='legal' and source_id=${d.draft_id}`
      )[0],
    ).toMatchObject({ draft_id: d.draft_id, proposal_id: null });
    await tx`select contract_handoff_tick(10)`;
    expect(
      (
        await tx`select count(*)::int n from activities a join contract_handoffs h on h.activity_id=a.id where h.step='legal' and h.draft_id=${d.draft_id} and a.assigned_to=${O} and not a.completed`
      )[0].n,
    ).toBe(1);
    await tx`select set_config('request.jwt.claims',${JSON.stringify({ sub: O, role: "authenticated" })},true)`;
    await tx.unsafe("SET LOCAL ROLE authenticated");
    await tx`select contract_draft_review(${d.draft_id},1,'approve',null,'<p>Texto de venda efetivamente aprovado pelo Jurídico e aceito pelo cliente.</p>','Revisão concluída')`;
    await tx`select contract_draft_issue_link(${d.draft_id})`;
    await tx`select contract_draft_mark_sent(${d.draft_id},'cliente@exemplo.invalid','email')`;
    await tx.unsafe("RESET ROLE");
    const [token] = await tx`select public_token from contract_drafts where id=${d.draft_id}`;
    await tx`select set_config('request.jwt.claims','{"role":"service_role"}',true)`;
    await tx`select contract_draft_public_decide(${token.public_token},'accept','Cliente de teste','Texto conferido')`;
    expect(
      (
        await tx`select draft_id,proposal_id from contract_handoffs where step='finance' and source_id=${d.draft_id}`
      )[0],
    ).toMatchObject({ draft_id: d.draft_id, proposal_id: null });
    await tx`select contract_handoff_tick(10)`;
    expect(
      (
        await tx`select count(*)::int n from activities a join contract_handoffs h on h.activity_id=a.id where h.step='finance' and h.draft_id=${d.draft_id} and a.assigned_to=${U} and not a.completed`
      )[0].n,
    ).toBe(1);
    await tx`select set_config('request.jwt.claims',${JSON.stringify({ sub: U, role: "authenticated" })},true)`;
    await tx.unsafe("SET LOCAL ROLE authenticated");
    for (const mode of ["inactive", "foreign"]) {
      await tx.unsafe("RESET ROLE");
      if (mode === "inactive") await tx`update legal_entities set active=false where id=${IDs[2]}`;
      else await tx`update legal_entities set workspace_id=${B} where id=${IDs[2]}`;
      await tx.unsafe("SET LOCAL ROLE authenticated");
      await expect(
        tx.savepoint(async (sp) => {
          await sp`select sales_standalone_contract_from_draft(${d.draft_id},'Entidade aceita deve continuar válida',${sp.json({ total_value: 17000, currency: "BRL" })})`;
        }),
      ).rejects.toThrow(/entidade legal/);
      await tx.unsafe("RESET ROLE");
      await tx`update legal_entities set active=true,workspace_id=${W} where id=${IDs[2]}`;
      await tx.unsafe("SET LOCAL ROLE authenticated");
    }
    const [result] =
      await tx`select sales_standalone_contract_from_draft(${d.draft_id},'Preparação após aceite real da minuta',${tx.json({ total_value: 17000, currency: "BRL", title: "Contrato preparado da minuta" })}) result`;
    const [row] =
      await tx`select status,body_html,proposal_id,quote_id,total_value,metadata,public_token,legal_entity_id,contracting_legal_entity_id from contracts where id=${result.result.contract_id}`;
    expect(row).toMatchObject({
      status: "draft",
      proposal_id: null,
      quote_id: null,
      body_html: "<p>Texto de venda efetivamente aprovado pelo Jurídico e aceito pelo cliente.</p>",
    });
    expect(Number(row.total_value)).toBe(17000);
    expect(row.public_token).toMatch(/^[0-9a-f]{48}$/);
    expect(row.legal_entity_id).toBe(IDs[2]);
    expect(row.contracting_legal_entity_id).toBe(IDs[2]);
    expect(row.metadata.accepted_contract_draft.id).toBe(d.draft_id);
    expect(row.metadata).not.toHaveProperty("accepted_proposal");
    await tx.unsafe("RESET ROLE");
    expect(
      (
        await tx`select count(*)::int n from contract_approvals where contract_id=${result.result.contract_id}`
      )[0].n,
    ).toBe(0);
    await tx.unsafe("SET LOCAL ROLE authenticated");
    await expect(
      tx.savepoint(async (sp) => {
        await sp`select contract_draft_reopen(${d.draft_id},3,'Não pode reabrir após contrato')`;
      }),
    ).rejects.toThrow();
    await expect(
      tx.savepoint(async (sp) => {
        await sp`update contracts set body_html='<p>Texto alterado sem novo aceite</p>' where id=${result.result.contract_id}`;
      }),
    ).rejects.toThrow();
    await tx.unsafe("RESET ROLE");
    await expect(
      tx.savepoint(async (sp) => {
        await sp`update sales_private.document_standalone_entries set reason='Tentativa de alterar trilha' where kind='contract' and document_id=${result.result.contract_id}`;
      }),
    ).rejects.toThrow();
    expect(
      (
        await tx`select count(*)::int n from sales_private.document_entry_insert_tickets where document_id=${result.result.contract_id}`
      )[0].n,
    ).toBe(0);
    await tx`delete from contracts where id=${result.result.contract_id}`;
    await tx.unsafe("SET LOCAL ROLE authenticated");
    await expect(
      tx.savepoint(async (sp) => {
        await sp`insert into contracts(id,workspace_id,owner_id,deal_id,title,role,document_kind,status,metadata) values(${result.result.contract_id},${W},${U},${IDs[0]},'Reuso de origem','provider','main','draft','{}')`;
      }),
    ).rejects.toThrow();
  });
});

it("standalone SQL history requires document view even for a legal approver", async () => {
  await subject(async (tx) => {
    const d = await draft(tx);
    await tx.unsafe("RESET ROLE");
    await tx`update job_role_permission_overrides set effect='deny' where workspace_id=${W} and role_id=${R} and permission_key='techcontracts.contract_drafts.view.workspace'`;
    await tx`select set_config('request.jwt.claims',${JSON.stringify({ sub: O, role: "authenticated" })},true)`;
    await tx.unsafe("SET LOCAL ROLE authenticated");
    expect((await tx`select contract_draft_is_approver(${W},${O}) ok`)[0].ok).toBe(true);
    await expect(
      tx.savepoint(async (sp) => {
        await sp`select sales_document_entry_get('draft',${d.draft_id})`;
      }),
    ).rejects.toThrow();
  });
});
it("standalone SQL rolls back the private ledger when caller RLS rejects insert", async () => {
  const id = randomUUID();
  await expect(
    subject(async (tx) => {
      await tx.unsafe("RESET ROLE");
      await tx.unsafe("ALTER POLICY proposal_create ON proposals WITH CHECK(false)");
      await tx.unsafe("SET LOCAL ROLE authenticated");
      await tx`insert into proposals(id,workspace_id,owner_id,title,variables) values(${id},${W},${U},'RLS deve recusar',${tx.json({ __standalone_entry: { reason: "Origem válida mas RLS deve recusar" } })})`;
    }),
  ).rejects.toThrow();
  expect(
    (
      await db`select count(*)::int n from sales_private.document_standalone_entries where document_id=${id}`
    )[0].n,
  ).toBe(0);
});
it("standalone SQL never grants direct ledger or callback access to API roles", async () => {
  for (const role of ["authenticated", "anon", "service_role"]) {
    expect(
      (
        await db`select has_table_privilege(${role},'sales_private.document_standalone_entries','SELECT,INSERT,UPDATE,DELETE') ok`
      )[0].ok,
    ).toBe(false);
    expect(
      (
        await db`select has_table_privilege(${role},'sales_private.document_entry_insert_tickets','SELECT,INSERT,UPDATE,DELETE') ok`
      )[0].ok,
    ).toBe(false);
    expect(
      (
        await db`select has_function_privilege(${role},'sales_private.document_entry_capture()','EXECUTE') ok`
      )[0].ok,
    ).toBe(false);
  }
  expect(
    (
      await db`select has_function_privilege('anon','public.sales_document_entry_get(text,uuid)','EXECUTE') ok`
    )[0].ok,
  ).toBe(false);
});

it("standalone SQL preserves trusted bootstrap but never exempts a human no-deal contract", async () => {
  await expect(
    subject(async (tx) => {
      await tx`insert into contracts(workspace_id,owner_id,title,role,document_kind,status,metadata) values(${W},${U},'Humano precisa justificar','provider','main','draft','{}')`;
    }),
  ).rejects.toThrow();
  const rollback = new Error("rollback");
  try {
    await db.begin(async (tx) => {
      const [row] =
        await tx`insert into contracts(workspace_id,owner_id,title,role,document_kind,status,metadata) values(${W},${U},'Bootstrap anterior preservado','provider','main','draft','{}') returning id`;
      expect(row.id).toBeTruthy();
      throw rollback;
    });
  } catch (error) {
    if (error !== rollback) throw error;
  }
});

it("standalone SQL excludes supplier templates from the sale draft editor", async () => {
  await subject(async (tx) => {
    const d = await draft(tx);
    await tx.unsafe("RESET ROLE");
    await tx`select set_config('request.jwt.claims',${JSON.stringify({ sub: O, role: "authenticated" })},true)`;
    await tx.unsafe("SET LOCAL ROLE authenticated");
    expect(await tx`select * from contract_draft_templates(${d.draft_id})`).toHaveLength(0);
    await expect(
      tx.savepoint(async (sp) => {
        await sp`select contract_draft_template_body(${d.draft_id},${IDs[1]})`;
      }),
    ).rejects.toThrow();
    await expect(
      tx.savepoint(async (sp) => {
        await sp`select contract_draft_review(${d.draft_id},1,'approve',${IDs[1]},'<p>Documento da compra não pertence à venda.</p>','Não deve passar')`;
      }),
    ).rejects.toThrow();
    await expect(
      tx.savepoint(async (sp) => {
        await sp`select contract_draft_merge_source(${d.draft_id},${IDs[1]})`;
      }),
    ).rejects.toThrow();
  });
});

it("standalone SQL prevents a normal proposal becoming standalone by removing its quote", async () => {
  await subject(async (tx) => {
    const [p] =
      await tx`insert into proposals(workspace_id,owner_id,deal_id,title,body,quote_id) values(${W},${U},${IDs[0]},'Proposta com cotação','Texto original',${IDs[1]}) returning id`;
    expect(
      (await tx`select sales_document_entry_get('proposal',${p.id}) result`)[0].result,
    ).toBeNull();
    await tx.unsafe("RESET ROLE");
    await tx`delete from job_role_permission_overrides where workspace_id=${W} and role_id=${R} and permission_key=${SPECIAL[0]}`;
    await tx.unsafe("SET LOCAL ROLE authenticated");
    await expect(
      tx.savepoint(async (sp) => {
        await sp`update proposals set quote_id=null where id=${p.id}`;
      }),
    ).rejects.toThrow();
    expect((await tx`select quote_id from proposals where id=${p.id}`)[0].quote_id).toBe(IDs[1]);
  });
});
it("standalone SQL keeps historical quote-less proposal editing without fabricated origin", async () => {
  await subject(async (tx) => {
    const id = randomUUID();
    await tx.unsafe("RESET ROLE");
    await tx`select set_config('request.jwt.claims','{}',true)`;
    await tx`insert into proposals(id,workspace_id,owner_id,title,body) values(${id},${W},${U},'Histórica sem cotação','Texto anterior')`;
    await tx`delete from job_role_permission_overrides where workspace_id=${W} and role_id=${R} and permission_key=${SPECIAL[0]}`;
    await tx`select set_config('request.jwt.claims',${JSON.stringify({ sub: U, role: "authenticated" })},true)`;
    await tx.unsafe("SET LOCAL ROLE authenticated");
    const [p] =
      await tx`update proposals set title='Histórica revisada' where id=${id} returning quote_id,title`;
    expect(p).toMatchObject({ quote_id: null, title: "Histórica revisada" });
    expect(
      (await tx`select sales_document_entry_get('proposal',${id}) result`)[0].result,
    ).toBeNull();
  });
});
it("standalone SQL prevents rewiring the source links of audited documents", async () => {
  await subject(async (tx) => {
    const p = await proposal(tx),
      d = await draft(tx),
      c = await contract(tx);
    await expect(
      tx.savepoint(async (sp) => {
        await sp`update proposals set quote_id=${IDs[1]} where id=${p.id}`;
      }),
    ).rejects.toThrow();
    await tx.unsafe("RESET ROLE");
    await expect(
      tx.savepoint(async (sp) => {
        await sp`update contract_drafts set proposal_id=${p.id} where id=${d.draft_id}`;
      }),
    ).rejects.toThrow();
    await expect(
      tx.savepoint(async (sp) => {
        await sp`update contracts set quote_id=${IDs[1]} where id=${c.id}`;
      }),
    ).rejects.toThrow();
  });
});

it("standalone SQL keeps immutable identities and preserves normal reassignment", async () => {
  await subject(async (tx) => {
    const p = await proposal(tx),
      d = await draft(tx),
      c = await contract(tx);
    for (const [table, id] of [
      ["proposals", p.id],
      ["contract_drafts", d.draft_id],
      ["contracts", c.id],
    ]) {
      await tx.unsafe("RESET ROLE");
      await expect(
        tx.savepoint(async (sp) => {
          await sp.unsafe(`update ${table} set id=$1 where id=$2`, [randomUUID(), id]);
        }),
      ).rejects.toThrow();
      await expect(
        tx.savepoint(async (sp) => {
          await sp.unsafe(`update ${table} set deal_id=$1 where id=$2`, [IDs[1], id]);
        }),
      ).rejects.toThrow();
      await expect(
        tx.savepoint(async (sp) => {
          await sp.unsafe(`update ${table} set workspace_id=$1 where id=$2`, [B, id]);
        }),
      ).rejects.toThrow();
    }
    await expect(
      tx.savepoint(async (sp) => {
        await sp`update contract_drafts set template_id=${IDs[1]} where id=${d.draft_id}`;
      }),
    ).rejects.toThrow();
    await tx.unsafe("SET LOCAL ROLE authenticated");
    await tx`update proposals set assigned_to=${O} where id=${p.id}`;
    await tx`update contracts set assigned_to=${O} where id=${c.id}`;
    expect(
      (await tx`select sales_document_entry_get('proposal',${p.id}) result`)[0].result.actor_id,
    ).toBe(U);
    expect(
      (await tx`select sales_document_entry_get('contract',${c.id}) result`)[0].result.actor_id,
    ).toBe(U);
  });
});

it("standalone SQL keeps legal review and template helpers in the active workspace", async () => {
  await subject(async (tx) => {
    const d = await draft(tx);
    await tx.unsafe("RESET ROLE");
    await tx`insert into workspace_members(workspace_id,user_id) values(${B},${O})`;
    await tx`insert into contract_draft_approvers(workspace_id,user_id,created_by) values(${B},${O},${U})`;
    await tx`update profiles set active_workspace_id=${B} where id=${O}`;
    await tx`select set_config('request.jwt.claims',${JSON.stringify({ sub: O, role: "authenticated" })},true)`;
    await tx.unsafe("SET LOCAL ROLE authenticated");
    expect((await tx`select contract_draft_is_approver(${W},${O}) ok`)[0].ok).toBe(true);
    await expect(
      tx.savepoint(async (sp) => {
        await sp`select * from contract_draft_templates(${d.draft_id})`;
      }),
    ).rejects.toThrow();
    await expect(
      tx.savepoint(async (sp) => {
        await sp`select contract_draft_template_body(${d.draft_id},${IDs[1]})`;
      }),
    ).rejects.toThrow();
    await expect(
      tx.savepoint(async (sp) => {
        await sp`select contract_draft_review(${d.draft_id},1,'save',null,'<p>Texto não pode mudar a partir do outro workspace.</p>','')`;
      }),
    ).rejects.toThrow();
    await tx.unsafe("RESET ROLE");
    expect(
      (await tx`select revision,status from contract_drafts where id=${d.draft_id}`)[0],
    ).toMatchObject({ revision: 1, status: "pending_legal" });
  });
});

it("standalone SQL validates exact monetary precision before creating a contract", async () => {
  await subject(async (tx) => {
    for (const value of [1.234, 1_000_000_000_000])
      await expect(
        tx.savepoint(async (sp) => {
          await sp`select sales_standalone_contract_from_draft(${IDs[0]},'Valor precisa caber sem arredondamento',${sp.json({ total_value: value, currency: "BRL" })})`;
        }),
      ).rejects.toThrow(/Confira valor/);
  });
});
