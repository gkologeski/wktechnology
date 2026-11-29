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
const container = "techerp-technical-request-ci-" + randomUUID();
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
    start = source.lastIndexOf(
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
  // Match the managed production migrator: owner/CREATEROLE, never SUPERUSER.
  // Ownership is transferred only inside this disposable synthetic cluster.
  await db.unsafe(`CREATE ROLE technical_scope_migrator NOLOGIN NOSUPERUSER CREATEROLE INHERIT;
    GRANT authenticated TO technical_scope_migrator WITH ADMIN OPTION;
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
    expect(actor).toBeTruthy();
  }
  await db`insert into service_catalog(id,workspace_id,name,code)values(${CAT},${W},'Fábrica de Software','fabrica_software')`;
  await db`insert into deals(id,workspace_id,owner_id,name,amount,description)values(${D},${W},${U},'Aplicativo',987654.32,'SALE_FINANCIAL_SECRET')`;
  await db`insert into quotes(id,workspace_id,deal_id,owner_id,total_amount)values(${Q},${W},${D},${U},987654.32)`;
  await db`insert into quote_line_items(id,workspace_id,quote_id,name,position,service_catalog_id,quantity,unit,unit_price,description)values(${L1},${W},${Q},'Aplicativo',1,${CAT},170,'h',987654.32,'PURCHASE_MARGIN_SECRET')`;
  await db`insert into deal_line_items(id,workspace_id,deal_id,name,position,service_catalog_id,quantity,unit,unit_price)values(${L2},${W},${D},'Aplicativo',1,${CAT},261,'h',987654.32)`;
  await db`insert into proposals(id,workspace_id,owner_id,title,body,version,status,locked,quote_id,deal_id,variables)values(${P},${W},${U},'Proposta','PROPOSAL_BODY_FINANCIAL_SECRET',1,'draft',false,${Q},${D},${db.json({ service_scope: scope(), private_purchase: "PURCHASE_PRIVATE_SECRET" })})`;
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
type Options = {
  missing?: boolean;
  deny?: boolean;
  inactive?: boolean;
  workspace?: string;
  readOnly?: boolean;
};
async function claims(tx: postgres.TransactionSql, actor: string, readOnly = false) {
  await tx.unsafe("RESET ROLE");
  const session = randomUUID();
  if (readOnly) await tx`insert into view_as_sessions(session_id,mode)values(${session},'role')`;
  await tx`select set_config('request.jwt.claims',${JSON.stringify({ sub: actor, role: "authenticated", session_id: session })},true)`;
  await tx.unsafe("SET LOCAL ROLE authenticated");
}
async function subject(fn: (tx: postgres.TransactionSql) => Promise<void>, opt: Options = {}) {
  const rollback = new Error("fixture rollback");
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
      if (opt.inactive) await tx`update workspace_members set status='inactive'where user_id=${U}`;
      // Setup is independently authorized fixture data; no business permissions are granted by migration.
      await tx`insert into deal_technical_scope_settings(workspace_id,manager_id,updated_by)values(${W},${O},${U})`;
      await claims(tx, U, opt.readOnly);
      await fn(tx);
      throw rollback;
    });
  } catch (e) {
    if (e !== rollback) throw e;
  }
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
it("technical scope SQL permits authorized request and assigned response", () =>
  subject(async (tx) => {
    const request = await create(tx);
    expect(request.status).toBe("requested");
    expect(request.items[0].quantity).toBe(170);
    await claims(tx, O);
    const ready = await manage(tx, request.id, 1, "respond_technical", {
      message: "Escopo técnico concluído com funcionalidades e critérios verificáveis.",
      responseScope: scope(),
    });
    expect(ready.status).toBe("ready");
    expect(ready.responseAuthorKind).toBe("technical");
    expect(ready.respondedBy).toBe(O);
    expect(ready.version).toBe(2);
  }));
it("technical scope SQL rejects missing permission", () =>
  expect(
    subject(
      async (tx) => {
        await create(tx);
      },
      { missing: true },
    ),
  ).rejects.toMatchObject({ code: "42501" }));
it("technical scope SQL respects explicit deny", () =>
  expect(
    subject(
      async (tx) => {
        await create(tx);
      },
      { deny: true },
    ),
  ).rejects.toMatchObject({ code: "42501" }));
it("technical scope SQL isolates another workspace", () =>
  expect(
    subject(
      async (tx) => {
        await create(tx);
      },
      { workspace: B },
    ),
  ).rejects.toMatchObject({ code: "42501" }));
it("technical scope SQL rejects inactive member", () =>
  expect(
    subject(
      async (tx) => {
        await create(tx);
      },
      { inactive: true },
    ),
  ).rejects.toMatchObject({ code: "42501" }));
it("technical scope SQL rejects read-only mutation", () =>
  expect(
    subject(
      async (tx) => {
        await create(tx);
      },
      { readOnly: true },
    ),
  ).rejects.toMatchObject({ code: "42501" }));
it("technical scope SQL exposes no financial fields to an assigned technical member", () =>
  subject(async (tx) => {
    const r = await create(tx);
    await claims(tx, O);
    const rows = await tx`select deal_technical_scope_context(${D}::uuid,${Q}::uuid,NULL) value`;
    const dto = rows[0].value;
    expect(dto.requests[0].id).toBe(r.id);
    expect(dto.items[0].quantity).toBe(170);
    const serialized = JSON.stringify(dto);
    for (const secret of [
      "987654.32",
      "SALE_FINANCIAL_SECRET",
      "PURCHASE_MARGIN_SECRET",
      "unit_price",
      "total_amount",
      "payment_terms",
      "margin",
    ])
      expect(serialized).not.toContain(secret);
    expect(await tx`select * from deals where id=${D}`).toHaveLength(0);
    expect(dto.requests[0].firstRespondedAt).toBeNull();
    expect(dto.requests[0].version).toBe(1);
  }));
it("technical scope SQL requires assignment even with workspace reply permission", () =>
  expect(
    subject(async (tx) => {
      const r = await create(tx);
      await tx.unsafe("RESET ROLE");
      await tx`insert into job_role_permission_overrides(workspace_id,role_id,permission_key,effect)values(${W},${L3},'techsales.technical_scope_reply.update.workspace','grant')`;
      await claims(tx, P);
      await manage(tx, r.id, 1, "respond_technical", {
        message: "Tentativa de resposta por outra pessoa não atribuída.",
        responseScope: scope(),
      });
    }),
  ).rejects.toThrow());
it("technical scope SQL attributes commercial self-response without technical approval", () =>
  subject(async (tx) => {
    const r = await create(tx);
    const ready = await manage(tx, r.id, 1, "respond_commercial", {
      message: "O Comercial detalhou diretamente o escopo com o cliente.",
      responseScope: scope(),
    });
    expect(ready.responseAuthorKind).toBe("commercial");
    expect(ready.respondedBy).toBe(U);
    expect(ready.history[1].authorKind).toBe("commercial");
  }));
it("technical scope SQL cannot forge technical authorship through a commercial action", () =>
  expect(
    subject(async (tx) => {
      const r = await create(tx);
      await manage(tx, r.id, 1, "respond_commercial", {
        message: "O Comercial não pode injetar uma aprovação técnica.",
        responseScope: scope(),
        responseAuthorKind: "technical",
      });
    }),
  ).rejects.toThrow());
it("technical scope SQL rejects unknown commercial keys before recording a request", () =>
  expect(
    subject(async (tx) => {
      await create(tx, { ...payload(), unit_price: 987654.32 });
    }),
  ).rejects.toThrow());
it("technical scope SQL preserves quoted IDs and rejects scopes from a different origin", () =>
  expect(
    subject(async (tx) => {
      const s = scope();
      s.services[0].id = L2;
      await create(tx, { ...payload(), initialScope: s });
    }),
  ).rejects.toThrow());
it("technical scope SQL rejects hidden deal rows despite workspace sales grants", () =>
  expect(
    subject(async (tx) => {
      await tx.unsafe("RESET ROLE");
      await tx.unsafe(
        "CREATE POLICY restrictive_deal_test ON deals AS RESTRICTIVE FOR SELECT TO authenticated USING(false)",
      );
      await claims(tx, U);
      await create(tx);
    }),
  ).rejects.toThrow());
it("technical scope SQL rejects hidden quote rows despite workspace sales grants", () =>
  expect(
    subject(async (tx) => {
      await tx.unsafe("RESET ROLE");
      await tx.unsafe(
        "CREATE POLICY restrictive_quote_test ON quotes AS RESTRICTIVE FOR SELECT TO authenticated USING(false)",
      );
      await claims(tx, U);
      await create(tx);
    }),
  ).rejects.toThrow());
it("technical scope SQL does not read hidden commercial rows through its reader role", () =>
  expect(
    subject(async (tx) => {
      await tx.unsafe("RESET ROLE");
      await tx.unsafe(
        "CREATE POLICY restrictive_deal_test ON deals AS RESTRICTIVE FOR SELECT TO authenticated USING(false)",
      );
      await claims(tx, U);
      await tx`select deal_technical_scope_context(${D}::uuid,${Q}::uuid,NULL)`;
    }),
  ).rejects.toThrow());
it("technical scope SQL preserves assigned technical projection if broad deal visibility is removed", () =>
  subject(async (tx) => {
    const r = await create(tx);
    await tx.unsafe("RESET ROLE");
    await tx.unsafe(
      "CREATE POLICY restrictive_deal_test ON deals AS RESTRICTIVE FOR SELECT TO authenticated USING(false)",
    );
    await claims(tx, O);
    const rows = await tx`select deal_technical_scope_context(${D}::uuid,${Q}::uuid,NULL) value`;
    expect(rows[0].value.requests[0].id).toBe(r.id);
  }));
it("technical scope SQL makes retries idempotent without duplicate events", () =>
  subject(async (tx) => {
    const op = randomUUID(),
      data = payload();
    const a = await create(tx, data, op),
      b = await create(tx, data, op);
    expect(a.id).toBe(b.id);
    expect(a.version).toBe(b.version);
    const count =
      await tx`select count(*)::int n from deal_technical_scope_events where request_id=${a.id}`;
    expect(count[0].n).toBe(1);
  }));
it("technical scope SQL rejects reusing an operation with different input", () =>
  expect(
    subject(async (tx) => {
      const op = randomUUID();
      await create(tx, payload(), op);
      await create(
        tx,
        { ...payload(), question: "Outra pergunta com a mesma chave idempotente." },
        op,
      );
    }),
  ).rejects.toThrow(/idempotente/));
it("technical scope SQL rejects stale request versions", () =>
  expect(
    subject(async (tx) => {
      const r = await create(tx);
      await claims(tx, O);
      await manage(tx, r.id, 1, "start", { message: "Iniciando a análise técnica deste escopo." });
      await claims(tx, U);
      await manage(tx, r.id, 1, "cancel", { message: "Cancelamento baseado em versão antiga." });
    }),
  ).rejects.toThrow(/REVISION_CONFLICT/));
it("technical scope SQL does not apply a ready response after source quantities change", () =>
  subject(async (tx) => {
    const r = await create(tx);
    await claims(tx, O);
    await manage(tx, r.id, 1, "respond_technical", {
      message: "Escopo técnico concluído e pronto para a proposta comercial.",
      responseScope: scope(),
    });
    await claims(tx, U);
    let rows = await tx`select deal_technical_scope_context(${D}::uuid,${Q}::uuid,NULL) value`;
    expect(rows[0].value.requests[0].capabilities.canApply).toBe(true);
    await tx.unsafe("RESET ROLE");
    await tx`update quote_line_items set quantity=171 where id=${L1}`;
    await claims(tx, U);
    rows = await tx`select deal_technical_scope_context(${D}::uuid,${Q}::uuid,NULL) value`;
    expect(rows[0].value.requests[0].capabilities.canApply).toBe(false);
    expect(rows[0].value.requests[0].items[0].quantity).toBe(170);
  }));
it("technical scope SQL keeps request history immutable", () =>
  expect(
    subject(async (tx) => {
      const r = await create(tx);
      await tx`update deal_technical_scope_events set message='Alterado' where request_id=${r.id}`;
    }),
  ).rejects.toThrow());
it("technical scope SQL prevents rewriting history even by the trusted ledger owner", () =>
  expect(
    subject(async (tx) => {
      const r = await create(tx);
      await tx.unsafe("RESET ROLE");
      await tx`update deal_technical_scope_events set message='Reescrever histórico' where request_id=${r.id}`;
    }),
  ).rejects.toThrow(/imutável/));
it("technical scope SQL rejects direct table writes", () =>
  expect(
    subject(async (tx) => {
      const r = await create(tx);
      await tx`update deal_technical_scope_requests set status='ready' where id=${r.id}`;
    }),
  ).rejects.toThrow());
it("technical scope SQL confines helper execution to internal readers", () =>
  subject(async (tx) => {
    const rows =
      await tx`select has_function_privilege('authenticated','public.deal_technical_scope_origin(jsonb,uuid,uuid,uuid)','EXECUTE') exposed,pg_has_role('authenticated','techerp_technical_scope_reader','MEMBER') membership`;
    expect(rows[0].exposed).toBe(false);
    expect(rows[0].membership).toBe(false);
  }));
it("technical scope SQL permits configured inactive future substitute without granting access", () =>
  subject(async (tx) => {
    await tx.unsafe("RESET ROLE");
    await tx`update workspace_members set status='inactive'where workspace_id=${W} and user_id=${P}`;
    await claims(tx, U);
    const rows =
      await tx`select deal_technical_scope_configure(${O}::uuid,${P}::uuid,${randomUUID()}::uuid) value`;
    expect(rows[0].value.configured).toBe(true);
    const c = await tx`select deal_technical_scope_context(${D}::uuid,${Q}::uuid,NULL) value`;
    expect(c[0].value.settings.substitute.active).toBe(false);
    expect(c[0].value.settings.substitute.eligible).toBe(false);
  }));
it("technical scope SQL refuses assignment to an inactive substitute", () =>
  expect(
    subject(async (tx) => {
      await tx.unsafe("RESET ROLE");
      await tx`update workspace_members set status='inactive'where workspace_id=${W} and user_id=${P}`;
      await tx`update deal_technical_scope_settings set substitute_id=${P} where workspace_id=${W}`;
      await claims(tx, U);
      await create(tx, { ...payload(), assigneeId: P });
    }),
  ).rejects.toThrow());
it("technical scope SQL retains explicit execution for the outer RPC owner after helper ownership changes", () =>
  subject(async (tx) => {
    const rows =
      await tx`select count(*)::int n from pg_proc helper cross join lateral aclexplode(helper.proacl) acl where helper.oid in('public.deal_technical_scope_commercial(jsonb,uuid,text,uuid)'::regprocedure,'public.deal_technical_scope_origin(jsonb,uuid,uuid,uuid)'::regprocedure) and acl.grantee=(select proowner from pg_proc where oid='public.deal_technical_scope_create(uuid,jsonb)'::regprocedure) and acl.privilege_type='EXECUTE'`;
    expect(rows[0].n).toBe(2);
  }));
it("technical scope SQL respects restrictive proposal RLS before capturing a proposal source", () =>
  expect(
    subject(async (tx) => {
      await tx.unsafe("RESET ROLE");
      await tx.unsafe(
        "CREATE POLICY restrictive_proposal_test ON proposals AS RESTRICTIVE FOR SELECT TO authenticated USING(false)",
      );
      await claims(tx, U);
      await create(tx, { ...payload(), proposalId: P });
    }),
  ).rejects.toThrow());
it("technical scope SQL captures only the approved technical projection of a visible proposal", () =>
  subject(async (tx) => {
    const r = await create(tx, { ...payload(), proposalId: P });
    await claims(tx, O);
    const rows =
      await tx`select deal_technical_scope_context(${D}::uuid,${Q}::uuid,${P}::uuid) value`;
    expect(rows[0].value.requests[0].id).toBe(r.id);
    for (const secret of ["PROPOSAL_BODY_FINANCIAL_SECRET", "PURCHASE_PRIVATE_SECRET", "987654.32"])
      expect(JSON.stringify(rows[0].value)).not.toContain(secret);
  }));
it("technical scope SQL bounds request pages and selects an older request explicitly", () =>
  subject(async (tx) => {
    const ids: string[] = [];
    for (let n = 0; n < 12; n++) {
      const r = await create(tx);
      ids.push(r.id);
      await manage(tx, r.id, 1, "cancel", {
        message: "Encerramento de solicitação para validar a paginação.",
      });
    }
    let rows =
      await tx`select deal_technical_scope_context(${D}::uuid,${Q}::uuid,NULL,NULL,0) value`;
    expect(rows[0].value.requests).toHaveLength(10);
    expect(rows[0].value.requestPage.total).toBe(12);
    expect(rows[0].value.requestPage.hasMore).toBe(true);
    rows = await tx`select deal_technical_scope_context(${D}::uuid,${Q}::uuid,NULL,NULL,10) value`;
    expect(rows[0].value.requests).toHaveLength(2);
    expect(rows[0].value.requestPage.hasMore).toBe(false);
    rows =
      await tx`select deal_technical_scope_context(${D}::uuid,${Q}::uuid,NULL,${ids[0]}::uuid,0) value`;
    expect(rows[0].value.requests).toHaveLength(1);
    expect(rows[0].value.requests[0].id).toBe(ids[0]);
  }));
it("technical scope SQL paginates immutable history against the selected version", () =>
  subject(async (tx) => {
    let r = await create(tx);
    for (let n = 1; n <= 22; n++)
      r = await manage(tx, r.id, r.version, "reschedule", {
        message: "Prazo ajustado com histórico imutável número " + n,
        firstResponseDueAt: "2036-01-01T12:00:00Z",
        deliveryDueAt: "2036-02-01T12:00:00Z",
      });
    expect(r.history).toHaveLength(20);
    expect(r.historyTotal).toBe(23);
    const ceiling = r.version;
    let rows = await tx`select deal_technical_scope_history(${r.id}::uuid,0,${ceiling}) value`;
    expect(rows[0].value.events).toHaveLength(20);
    expect(rows[0].value.total).toBe(23);
    expect(rows[0].value.hasMore).toBe(true);
    await manage(tx, r.id, r.version, "reschedule", {
      message: "Novo prazo sem mudar a janela histórica anterior.",
      firstResponseDueAt: "2036-01-01T12:00:00Z",
      deliveryDueAt: "2036-02-02T12:00:00Z",
    });
    rows = await tx`select deal_technical_scope_history(${r.id}::uuid,20,${ceiling}) value`;
    expect(rows[0].value.events).toHaveLength(3);
    expect(rows[0].value.events.map((e: { version: number }) => e.version)).toEqual([21, 22, 23]);
    expect(rows[0].value.hasMore).toBe(false);
  }));
it("technical scope SQL bounds queue pages without hiding later entries", () =>
  subject(async (tx) => {
    await tx.unsafe("RESET ROLE");
    await tx`insert into deal_technical_scope_requests(workspace_id,deal_id,quote_id,title,question,assignee_id,requested_by,first_response_due_at,delivery_due_at,status,source_items,initial_scope)select ${W},${D},${Q},'Solicitação técnica '||n,'Contexto técnico para página '||n,${O},${U},'2036-01-01'::timestamptz,'2036-01-02'::timestamptz,'cancelled','[]'::jsonb,${tx.json(scope())}::jsonb from generate_series(1,105)n`;
    await claims(tx, O);
    let rows = await tx`select deal_technical_scope_queue(0) value`;
    expect(rows[0].value.items).toHaveLength(100);
    expect(rows[0].value.total).toBe(105);
    expect(rows[0].value.hasMore).toBe(true);
    rows = await tx`select deal_technical_scope_queue(100) value`;
    expect(rows[0].value.items).toHaveLength(5);
    expect(rows[0].value.hasMore).toBe(false);
  }));
it("technical scope SQL refuses non-finite deadlines on creation", () =>
  expect(
    subject(async (tx) => {
      await create(tx, { ...payload(), firstResponseDueAt: "infinity", deliveryDueAt: "infinity" });
    }),
  ).rejects.toThrow());
it("technical scope SQL refuses non-finite deadlines when rescheduling", () =>
  expect(
    subject(async (tx) => {
      const r = await create(tx);
      await manage(tx, r.id, 1, "reschedule", {
        message: "Prazos devem ser instantes finitos.",
        firstResponseDueAt: "infinity",
        deliveryDueAt: "infinity",
      });
    }),
  ).rejects.toThrow());
it("technical scope SQL refuses an empty response scope even through direct RPC", () =>
  expect(
    subject(async (tx) => {
      const r = await create(tx),
        empty = scope();
      for (const field of Object.keys(empty.general))
        empty.general[field as keyof typeof empty.general] = " \n\t ";
      empty.services[0].answers = { features: " \n\t " };
      await claims(tx, O);
      await manage(tx, r.id, 1, "respond_technical", {
        message: "Uma mensagem longa não substitui o preenchimento do escopo técnico.",
        responseScope: empty,
      });
    }),
  ).rejects.toThrow(/ao menos uma/));
it("technical scope SQL preserves assigned dual-role replies when quote access is denied without admitting other technicians", async () => {
  await subject(async (tx) => {
    const r = await create(tx);
    await tx.unsafe("RESET ROLE");
    for (const permission of [
      "techsales.technical_scope.view.own",
      "techsales.deals.view.workspace",
    ])
      await tx`insert into job_role_permission_overrides(workspace_id,role_id,permission_key,effect)values(${W},${Q},${permission},'grant')`;
    await claims(tx, O);
    const rows = await tx`select deal_technical_scope_context(${D}::uuid,${Q}::uuid,NULL) value`;
    expect(rows[0].value.requests[0].id).toBe(r.id);
    expect(rows[0].value.requests[0].capabilities.canRespondTechnical).toBe(true);
    expect(rows[0].value.capabilities.canCreate).toBe(false);
  });
  await expect(
    subject(async (tx) => {
      await create(tx);
      await tx.unsafe("RESET ROLE");
      for (const permission of [
        "techsales.technical_scope.view.own",
        "techsales.deals.view.workspace",
      ])
        await tx`insert into job_role_permission_overrides(workspace_id,role_id,permission_key,effect)values(${W},${L3},${permission},'grant')`;
      await claims(tx, P);
      await tx`select deal_technical_scope_context(${D}::uuid,${Q}::uuid,NULL)`;
    }),
  ).rejects.toThrow();
});
it("technical scope SQL retains catalogue tenant and manual invariants before preparing its validation copy", async () => {
  await expect(
    subject(async (tx) => {
      const foreign = randomUUID();
      await tx.unsafe("RESET ROLE");
      await tx`insert into service_catalog(id,workspace_id,name)values(${foreign},${B},'FOREIGN_CATALOG_SECRET')`;
      await tx`update quote_line_items set service_catalog_id=${foreign} where id=${L1}`;
      await claims(tx, U);
      const s = scope();
      s.services[0].service_catalog_id = foreign;
      await create(tx, { ...payload(), initialScope: s });
    }),
  ).rejects.toThrow(/workspace/);
  await expect(
    subject(async (tx) => {
      await tx.unsafe("RESET ROLE");
      await tx`delete from quote_line_items where quote_id=${Q}`;
      await tx`delete from deal_line_items where deal_id=${D}`;
      await claims(tx, U);
      const s = scope();
      s.services[0].origin = "manual";
      await create(tx, { ...payload(), initialScope: s });
    }),
  ).rejects.toThrow(/manual/);
});
