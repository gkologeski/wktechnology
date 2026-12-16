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
const container = "techerp-service-scope-ci-" + randomUUID();
const W = "aaaaaaaa-0000-4000-8000-00000000000a",
  B = "aaaaaaaa-0000-4000-8000-00000000000b";
const U = "10000000-0000-4000-8000-000000000002",
  O = "10000000-0000-4000-8000-000000000001",
  P = "10000000-0000-4000-8000-000000000003";
const R = "30000000-0000-4000-8000-0000000000a8";
const RB = "30000000-0000-4000-8000-0000000000b8";
const templateId = (n: number) => `70000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const LEGACY_PURCHASE = templateId(90),
  LEGACY_SENT = templateId(91);
const Q = "50000000-0000-4000-8000-000000000001",
  D = "50000000-0000-4000-8000-000000000002",
  L1 = "50000000-0000-4000-8000-000000000003",
  L2 = "50000000-0000-4000-8000-000000000004",
  L3 = "50000000-0000-4000-8000-000000000005",
  CAT = "50000000-0000-4000-8000-000000000006",
  FOREIGN = "50000000-0000-4000-8000-000000000007";
const native =
  (process.platform === "darwin" || process.platform === "linux") &&
  process.env.TECHERP_NATIVE_PG === "1";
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
        "-k " + temporary + " -h '' -F -p 5432",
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
    ["0127_rbac_wk_vis_local_per_role", "user_effective_permissions"],
    ["0120_activities_team_scope_active_membership", "my_team_member_pairs"],
    ["0046_view_as_role_only_readonly", "is_read_only_view"],
    ["0216_work_core_prepare", "work_access_context"],
    ["0216_work_core_prepare", "work_context_access"],
    ["0222_order4_sales_prepare", "sales_access_context"],
    ["0222_order4_sales_prepare", "sales_context_access"],
    ["0222_order4_sales_prepare", "sales_record_context_access"],
    ["0222_order4_sales_prepare", "sales_record_access"],
    ["0222_order4_sales_prepare", "sales_area_authorize"],
    ["0289_sales_row_guard_child_skip_context", "sales_row_guard"],
  ])
    await db.unsafe(sourceFunction("drizzle/migrations/" + file + ".sql", name));
  await db.unsafe(readFileSync("tests/fixtures/contract-proposal.sql", "utf8"));
  await db.unsafe(`CREATE SCHEMA extensions;CREATE EXTENSION pgcrypto WITH SCHEMA extensions;GRANT USAGE ON SCHEMA extensions TO authenticated;
    ALTER TABLE companies ADD COLUMN legal_name text,ADD COLUMN trade_name text;
    ALTER TABLE proposals ADD COLUMN variables jsonb DEFAULT '{}',ADD COLUMN design_json jsonb,
      ADD COLUMN expires_at timestamptz,ADD COLUMN updated_at timestamptz DEFAULT now(),
      ADD COLUMN esign_document_id uuid,
      ADD COLUMN legal_entity_id uuid,ADD COLUMN proposal_template_id uuid,
      ADD COLUMN installments_count integer,ADD COLUMN installments_due_day integer,
      ADD COLUMN validity_days integer DEFAULT 90,ADD COLUMN payment_method text,
      ADD COLUMN payment_notes text,ADD COLUMN payment_terms jsonb DEFAULT '{}';
    CREATE TYPE quote_status AS ENUM('draft','published','sent','accepted','declined','expired');
    CREATE TYPE proposal_status AS ENUM('draft','in_review','approved','sent','accepted','rejected','expired','canceled');
    CREATE TABLE quotes(id uuid PRIMARY KEY,workspace_id uuid,owner_id uuid,assigned_to uuid,status text,valid_until date,public_token text,accepted_at timestamptz,declined_at timestamptz,signature_name text);
    ALTER TABLE quotes ENABLE ROW LEVEL SECURITY;ALTER TABLE deals ENABLE ROW LEVEL SECURITY;
    GRANT SELECT ON quotes,deals TO authenticated;
    CREATE POLICY source_quote_view ON quotes FOR SELECT TO authenticated USING(sales_context_access((SELECT sales_access_context()),workspace_id,'techsales.quotes','view',ARRAY[coalesce(assigned_to,owner_id)]));
    CREATE POLICY source_deal_view ON deals FOR SELECT TO authenticated USING(sales_context_access((SELECT sales_access_context()),workspace_id,'techsales.deals','view',ARRAY[coalesce(assigned_to,owner_id)]));
    CREATE TABLE proposal_approvals(proposal_id uuid,status text,reviewer_id uuid,requested_by uuid,review_version integer);
    GRANT SELECT ON proposal_approvals TO authenticated;
    CREATE TABLE contract_templates(id uuid PRIMARY KEY,workspace_id uuid,role text,status text);
    CREATE TABLE proposal_templates(id uuid PRIMARY KEY,workspace_id uuid,contract_template_id uuid);
    ALTER TABLE proposal_templates ENABLE ROW LEVEL SECURITY;
    GRANT SELECT ON proposal_templates TO authenticated;
    CREATE POLICY template_view ON proposal_templates FOR SELECT TO authenticated USING(sales_context_access((SELECT sales_access_context()),workspace_id,'techsales.proposal_templates','view',ARRAY[]::uuid[]));
    INSERT INTO sales_resource_catalog VALUES('proposals','techsales.proposals',ARRAY['assigned_to','owner_id'],false,NULL,NULL,'id');
    GRANT SELECT,INSERT,UPDATE ON proposals TO authenticated;
    GRANT SELECT,UPDATE ON proposals TO service_role;
    CREATE TRIGGER sales_row_guard BEFORE INSERT OR UPDATE ON proposals FOR EACH ROW EXECUTE FUNCTION sales_row_guard('[{"column":"quote_id","table":"quotes","reference":"id"},{"column":"deal_id","table":"deals","reference":"id"}]');
    `);
  const policies = readFileSync("drizzle/migrations/0223_order4_sales_activate.sql", "utf8")
    .split("\n")
    .filter((line) =>
      /^CREATE POLICY sales_(view|create|update) ON public\."proposals" /.test(line),
    );
  if (policies.length !== 3) throw Error("Production proposal policies missing");
  for (const policy of policies) await db.unsafe(policy);
  const publish = readFileSync("drizzle/migrations/0223_order4_sales_activate.sql", "utf8")
    .split("\n")
    .find((line) => line.startsWith("CREATE POLICY sales_proposal_publish "));
  if (!publish) throw Error("Production publish policy missing");
  await db.unsafe(publish);
  await db.unsafe(readFileSync("drizzle/migrations/0334_contract_accepted_proposal.sql", "utf8"));
  await db.unsafe(
    readFileSync("drizzle/migrations/0491_proposal_service_scope_atomic.sql", "utf8"),
  );
  await db.unsafe(
    "CREATE TRIGGER zzzz_sales_proposal BEFORE INSERT OR UPDATE ON proposals FOR EACH ROW EXECUTE FUNCTION sales_proposal_guard()",
  );
  await db`insert into workspaces(id) values(${W}),(${B})`;
  await db`insert into profiles(id,active_workspace_id) values(${U},${W}),(${O},${W})`;
  await db`insert into workspace_members(workspace_id,user_id) values(${W},${U}),(${B},${U}),(${W},${O})`;
  await db`insert into job_roles(id,workspace_id) values(${R},${W}),(${RB},${B})`;
  await db`insert into user_job_roles(role_id,user_id,workspace_id,owner_id) values(${R},${U},${W},${U}),(${RB},${U},${B},${U})`;
  await db`insert into service_catalog(id,workspace_id,name) values(${CAT},${W},'Consultoria'),(${FOREIGN},${B},'Serviço estrangeiro')`;
  await db`insert into quotes(id,workspace_id,owner_id) values(${Q},${W},${U}),(${FOREIGN},${B},${U})`;
  await db`insert into deals(id,workspace_id,owner_id) values(${D},${W},${U})`;
  await db`insert into quote_line_items(id,workspace_id,quote_id,name,position,service_catalog_id) values(${L1},${W},${Q},'Mesmo serviço',1,${CAT}),(${L2},${W},${Q},'Mesmo serviço',2,${CAT}),(${FOREIGN},${B},${FOREIGN},'Outro workspace',1,${FOREIGN})`;
  await db`insert into deal_line_items(id,workspace_id,deal_id,name,position,service_catalog_id) values(${L3},${W},${D},'Serviço do negócio',1,${CAT})`;
  await db`insert into proposals(id,workspace_id,owner_id,title,body,version,status,locked,quote_id,deal_id,variables) values(${P},${W},${U},'Proposta','Corpo inicial',1,'draft',false,${Q},${D},${db.json({ scope_brief: { services: [{ billing: "R$ 900", answers: { rate_and_timesheet: "R$ 900/h" } }] }, unrelated: "preserve", purchase_private: "confidential" })})`;
  await db`insert into contract_templates(id,workspace_id,role,status) values(${templateId(20)},${W},'provider','draft'),(${templateId(21)},${W},'client','published'),(${templateId(22)},${W},NULL,'published'),(${templateId(23)},${B},'provider','published')`;
  await db`insert into proposal_templates(id,workspace_id,contract_template_id) values(${templateId(1)},${W},NULL),(${templateId(2)},${W},${templateId(20)}),(${templateId(3)},${W},${templateId(21)}),(${templateId(4)},${W},${templateId(22)}),(${templateId(5)},${W},${templateId(23)}),(${templateId(6)},${W},${templateId(99)}),(${templateId(7)},${B},NULL)`;
  // Legacy records are seeded before the additive guard; migration must not rewrite them.
  await db`insert into proposals(id,workspace_id,owner_id,title,body,version,status,locked,proposal_template_id,quote_id,deal_id,variables) values(${LEGACY_PURCHASE},${W},${U},'Legado compra','Texto legado',1,'draft',false,${templateId(3)},${Q},${D},'{}')`;
  await db`insert into proposals(id,workspace_id,owner_id,title,body,version,status,locked,sent_at,proposal_template_id,quote_id,deal_id,variables) values(${LEGACY_SENT},${W},${U},'Legado enviado','Texto selado',1,'sent',true,now(),${templateId(3)},${Q},${D},'{}')`;
  await db.unsafe(readFileSync("drizzle/migrations/0492_proposal_template_audience.sql", "utf8"));
  await db.unsafe(readFileSync("drizzle/migrations/0569_proposal_civil_expiry.sql", "utf8"));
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

const general = {
  objective: "Objetivo técnico",
  expected_result: "",
  deliverables: "",
  acceptance: "",
  timeline: "",
  client_responsibilities: "",
  general_exclusions: "",
};
const item = (id: string, activity: string) => ({
  id,
  origin: "item",
  service_catalog_id: CAT,
  name: "Mesmo serviço",
  serviceType: "consultoria",
  modality: "hourly",
  answers: { activities: activity },
  freeNotes: "",
  modalityNotes: "",
});
const scope = () => ({
  version: 2,
  general: { ...general },
  services: [item(L1, "Primeiro item"), item(L2, "Segundo item")],
  archivedServices: [] as Array<ReturnType<typeof item>>,
});
type SubjectOptions = {
  keys?: boolean;
  deny?: boolean;
  inactive?: boolean;
  workspace?: string;
  readOnly?: boolean;
  ownOnly?: boolean;
  publisherOnly?: boolean;
  noTemplateView?: boolean;
};
async function subject(
  fn: (tx: postgres.TransactionSql) => Promise<void>,
  options: SubjectOptions = {},
) {
  const rollback = new Error("fixture rollback");
  try {
    await db.begin(async (tx) => {
      const workspace = options.workspace ?? W;
      await tx`update profiles set active_workspace_id=${workspace} where id=${U}`;
      if (options.inactive)
        await tx`update workspace_members set status='inactive' where user_id=${U}`;
      if (options.keys !== false) {
        for (const [ws, role] of [
          [W, R],
          [B, RB],
        ]) {
          for (const action of ["view", "create", "update"]) {
            if (options.publisherOnly && action !== "view") continue;
            await tx`insert into job_role_permission_overrides(workspace_id,role_id,permission_key,effect) values(${ws},${role},${"techsales.proposals." + action + (options.ownOnly ? ".own" : ".workspace")},${options.deny && action !== "view" ? "deny" : "grant"})`;
          }
          for (const action of ["view", "manage"])
            await tx`insert into job_role_permission_overrides(workspace_id,role_id,permission_key,effect) values(${ws},${role},${"techsales.proposal_send." + action + ".workspace"},'grant')`;
          for (const resource of ["quotes", "deals"])
            await tx`insert into job_role_permission_overrides(workspace_id,role_id,permission_key,effect) values(${ws},${role},${"techsales." + resource + ".view.workspace"},'grant')`;
          if (!options.noTemplateView)
            await tx`insert into job_role_permission_overrides(workspace_id,role_id,permission_key,effect) values(${ws},${role},'techsales.proposal_templates.view.workspace','grant')`;
        }
      }
      const session = randomUUID();
      if (options.readOnly)
        await tx`insert into view_as_sessions(session_id,mode) values(${session},'role')`;
      await tx`select set_config('request.jwt.claims',${JSON.stringify({ sub: U, role: "authenticated", session_id: session })},true)`;
      await tx.unsafe("SET LOCAL ROLE authenticated");
      await fn(tx);
      throw rollback;
    });
  } catch (error) {
    if (error !== rollback) throw error;
  }
}
async function saveScope(tx: postgres.TransactionSql, value: unknown = scope()) {
  const rows =
    await tx`update proposals set body='Corpo salvo',variables=jsonb_set(variables,'{service_scope}',${tx.json(value as postgres.JSONValue)}::jsonb) where id=${P} returning version,variables`;
  if (!rows.length) throw Error("No permitted row");
  return rows[0];
}
async function admin(tx: postgres.TransactionSql, fn: () => Promise<unknown>) {
  await tx.unsafe("RESET ROLE");
  // Fixture changes represent independently authorized source maintenance.
  await tx`select set_config('request.jwt.claims','{}',true)`;
  await fn();
  await tx`select set_config('request.jwt.claims',${JSON.stringify({ sub: U, role: "authenticated" })},true)`;
  await tx.unsafe("SET LOCAL ROLE authenticated");
}

it("service scope SQL permits an authorized active member", () =>
  subject(async (tx) => {
    const row = await saveScope(tx);
    expect(row.version).toBe(2);
    expect(row.variables.service_scope.services.map((s: { id: string }) => s.id)).toEqual([L1, L2]);
    expect(row.variables.scope_brief.services[0].billing).toBe("R$ 900");
    expect(row.variables.unrelated).toBe("preserve");
  }));
it("service scope SQL rejects missing permission", async () => {
  await expect(
    subject(
      async (tx) => {
        await saveScope(tx);
      },
      { keys: false },
    ),
  ).rejects.toThrow();
});
it("service scope SQL respects explicit deny", async () => {
  await expect(
    subject(
      async (tx) => {
        await saveScope(tx);
      },
      { deny: true },
    ),
  ).rejects.toThrow();
});
it("service scope SQL isolates another authorized workspace", async () => {
  await expect(
    subject(
      async (tx) => {
        await saveScope(tx);
      },
      { workspace: B },
    ),
  ).rejects.toThrow();
});
it("service scope SQL rejects inactive membership", async () => {
  await expect(
    subject(
      async (tx) => {
        await saveScope(tx);
      },
      { inactive: true },
    ),
  ).rejects.toThrow();
});
it("service scope SQL rejects writes in read-only mode", async () => {
  await expect(
    subject(
      async (tx) => {
        await saveScope(tx);
      },
      { readOnly: true },
    ),
  ).rejects.toThrow();
});
it("service scope SQL keeps duplicate catalog services independent by line ID", () =>
  subject(async (tx) => {
    const row = await saveScope(tx);
    expect(row.variables.service_scope.services[0].answers.activities).toBe("Primeiro item");
    expect(row.variables.service_scope.services[1].answers.activities).toBe("Segundo item");
  }));
it("service scope SQL preserves legacy free notes of six thousand characters", () =>
  subject(async (tx) => {
    const migrated = scope();
    migrated.services[0]!.freeNotes = "x".repeat(6000);
    const saved = await saveScope(tx, migrated);
    expect(saved.variables.service_scope.services[0].freeNotes).toHaveLength(6000);
  }));
it("service scope SQL rejects another item's identity and incomplete item sets", async () => {
  const foreign = scope();
  foreign.services[0]!.id = FOREIGN;
  await expect(
    subject(async (tx) => {
      await saveScope(tx, foreign);
    }),
  ).rejects.toThrow("Item fora");
  const missing = scope();
  missing.services.pop();
  await expect(
    subject(async (tx) => {
      await saveScope(tx, missing);
    }),
  ).rejects.toThrow("todos os itens");
});
it("service scope SQL rejects financial fields and answers from another family", async () => {
  const financial = {
    ...scope(),
    services: scope().services.map((s) => ({ ...s, billing: "R$ 100" })),
  };
  await expect(
    subject(async (tx) => {
      await saveScope(tx, financial);
    }),
  ).rejects.toThrow("Campos do serviço");
  const wrong = scope();
  wrong.services[0]!.answers = { rate_and_timesheet: "R$ 100/h" } as never;
  await expect(
    subject(async (tx) => {
      await saveScope(tx, wrong);
    }),
  ).rejects.toThrow("Respostas incompatíveis");
});
it("service scope SQL rejects foreign source links even without matching source items", async () => {
  await expect(
    subject(async (tx) => {
      await tx`update proposals set quote_id=${FOREIGN},deal_id=NULL where id=${P}`;
    }),
  ).rejects.toThrow("outro workspace");
});
it("service scope SQL cannot inspect a known source hidden by restrictive RLS in the same workspace", async () => {
  await expect(
    subject(async (tx) => {
      await admin(tx, async () => {
        await tx`update quotes set owner_id=${O} where id=${Q}`;
        await tx.unsafe(
          "CREATE POLICY fixture_hidden_quote ON quotes AS RESTRICTIVE FOR SELECT TO authenticated USING(owner_id=auth.uid())",
        );
      });
      expect(await tx`select id from proposals where id=${P}`).toHaveLength(1);
      expect(await tx`select id from quotes where id=${Q}`).toHaveLength(0);
      await saveScope(tx);
    }),
  ).rejects.toThrow("Cotação de origem indisponível");
});
it("service scope SQL rejects a catalog substitution on a valid item", async () => {
  const wrong = scope();
  wrong.services[0]!.service_catalog_id = FOREIGN;
  await expect(
    subject(async (tx) => {
      await saveScope(tx, wrong);
    }),
  ).rejects.toThrow("Serviço diferente");
});
it("service scope SQL permits only stable manual UUIDs when there are no source items", () =>
  subject(async (tx) => {
    const manual = {
      ...scope(),
      services: [{ ...item(L3, "Escopo manual"), origin: "manual", service_catalog_id: null }],
    };
    await admin(tx, () => tx`update proposals set quote_id=NULL,deal_id=NULL where id=${P}`);
    expect((await saveScope(tx, manual)).variables.service_scope.services[0].id).toBe(L3);
  }));
it("service scope SQL uses deal items only when the quote has no lines", () =>
  subject(async (tx) => {
    await admin(tx, () => tx`delete from quote_line_items where quote_id=${Q}`);
    const fallback = { ...scope(), services: [item(L3, "Escopo do negócio")] };
    expect((await saveScope(tx, fallback)).variables.service_scope.services[0].id).toBe(L3);
  }));
it("service scope SQL archives every removed item and preserves its exact payload", () =>
  subject(async (tx) => {
    const initial = scope();
    await saveScope(tx, initial);
    await admin(tx, () => tx`delete from quote_line_items where id=${L2}`);
    const next = {
      ...initial,
      services: [initial.services[0]!],
      archivedServices: [initial.services[1]!],
    };
    const saved = await saveScope(tx, next);
    expect(saved.variables.service_scope.archivedServices).toEqual([initial.services[1]]);
  }));
it("service scope SQL refuses silently discarded or rewritten archives", async () => {
  await expect(
    subject(async (tx) => {
      const initial = scope();
      await saveScope(tx, initial);
      await admin(tx, () => tx`delete from quote_line_items where id=${L2}`);
      await saveScope(tx, { ...initial, services: [initial.services[0]!], archivedServices: [] });
    }),
  ).rejects.toThrow("Preserve os itens");
  await expect(
    subject(async (tx) => {
      const initial = scope();
      await saveScope(tx, initial);
      await admin(tx, () => tx`delete from quote_line_items where id=${L2}`);
      await saveScope(tx, {
        ...initial,
        services: [initial.services[0]!],
        archivedServices: [{ ...initial.services[1]!, freeNotes: "Alterado" }],
      });
    }),
  ).rejects.toThrow("arquivado desconhecido ou alterado");
});
it("service scope SQL refuses deleting a persisted structured scope", async () => {
  await expect(
    subject(async (tx) => {
      await saveScope(tx);
      await tx`update proposals set variables=variables-'service_scope' where id=${P}`;
    }),
  ).rejects.toThrow("deve ser preservado");
});
it("service scope SQL invalidates approval once for a complete content write", () =>
  subject(async (tx) => {
    await admin(tx, () => tx`update proposals set status='in_review' where id=${P}`);
    const rows =
      await tx`update proposals set body='Escopo novo',design_json='{"changed":true}',payment_terms='{"note":"termos"}',variables=jsonb_set(variables,'{service_scope}',${tx.json(scope())}) where id=${P} returning status,version`;
    expect(rows[0]).toEqual({ status: "draft", version: 2 });
  }));
it("service scope SQL invalidates review for a visual-only change", () =>
  subject(async (tx) => {
    await admin(tx, () => tx`update proposals set status='in_review' where id=${P}`);
    expect(
      (
        await tx`update proposals set design_json='{"changed":true}' where id=${P} returning status,version`
      )[0],
    ).toEqual({ status: "draft", version: 2 });
  }));
it("service scope SQL never lets publishing authority edit technical content", async () => {
  await expect(
    subject(
      async (tx) => {
        await saveScope(tx);
      },
      { publisherOnly: true },
    ),
  ).rejects.toThrow("Sem permissão");
});
it("service scope SQL rejects changes to sent and accepted rows even with malformed unlocked flags", async () => {
  for (const status of ["sent", "accepted", "rejected"]) {
    await expect(
      subject(async (tx) => {
        await admin(tx, () => tx`update proposals set status=${status},locked=false where id=${P}`);
        await saveScope(tx);
      }),
    ).rejects.toThrow("selada");
  }
});
it("service scope SQL snapshot contains only active scope and survives later source edits", () =>
  subject(async (tx) => {
    const initial = scope();
    await saveScope(tx, initial);
    await admin(tx, () => tx`delete from quote_line_items where id=${L2}`);
    await saveScope(tx, {
      ...initial,
      services: [initial.services[0]!],
      archivedServices: [initial.services[1]!],
    });
    const sent =
      await tx`update proposals set status='sent',locked=true,sent_at=now() where id=${P} returning version`;
    const doc = (
      await tx`select document from proposal_document_versions where proposal_id=${P} and version=${sent[0]!.version}`
    )[0]!.document;
    expect(doc.proposal.service_scope.services).toHaveLength(1);
    expect(doc.proposal.service_scope.archivedServices).toEqual([]);
    expect(doc.proposal.variables).toBeUndefined();
    expect(JSON.stringify(doc.proposal.service_scope)).not.toContain("R$ 900");
    expect(JSON.stringify(doc)).not.toContain("purchase_private");
    await admin(
      tx,
      () => tx`update quote_line_items set name='Alterado após envio' where id=${L1}`,
    );
    await tx.unsafe("RESET ROLE");
    await tx`select set_config('request.jwt.claims',${JSON.stringify({ role: "service_role" })},true)`;
    await tx.unsafe("SET LOCAL ROLE service_role");
    await tx`update proposals set status='accepted',decided_at=now() where id=${P}`;
    const after = (
      await tx`select document from proposal_document_versions where proposal_id=${P} and version=${sent[0]!.version}`
    )[0]!.document;
    expect(after).toEqual(doc);
  }));
it("service scope SQL does not publish or reconstruct legacy scope_brief", () =>
  subject(async (tx) => {
    const sent =
      await tx`update proposals set status='sent',locked=true,sent_at=now() where id=${P} returning version`;
    const doc = (
      await tx`select document from proposal_document_versions where proposal_id=${P} and version=${sent[0]!.version}`
    )[0]!.document;
    expect(doc.proposal.service_scope).toBeUndefined();
    expect(doc.proposal.variables).toBeUndefined();
  }));
it("service scope SQL honors own scope when another person owns the proposal", async () => {
  await expect(
    subject(
      async (tx) => {
        await admin(tx, () => tx`update proposals set owner_id=${O} where id=${P}`);
        await saveScope(tx);
      },
      { ownOnly: true },
    ),
  ).rejects.toThrow();
});

async function selectTemplate(tx: postgres.TransactionSql, id: string | null, proposal = P) {
  const rows =
    await tx`update proposals set proposal_template_id=${id} where id=${proposal} returning proposal_template_id,version`;
  if (!rows.length) throw Error("No permitted row");
  return rows[0]!;
}
it("sales template SQL permits an authorized active member without contract catalogue grants", () =>
  subject(async (tx) => {
    expect(
      (
        await tx`select has_table_privilege('authenticated','contract_templates','SELECT') allowed`
      )[0]!.allowed,
    ).toBe(false);
    expect((await selectTemplate(tx, templateId(2))).proposal_template_id).toBe(templateId(2));
    // Linked contract status is draft; audience alone governs proposal eligibility.
    expect((await selectTemplate(tx, templateId(1))).proposal_template_id).toBe(templateId(1));
  }));
it("sales template SQL rejects missing permission", async () => {
  await expect(
    subject(
      async (tx) => {
        await selectTemplate(tx, templateId(2));
      },
      { keys: false },
    ),
  ).rejects.toThrow();
});
it("sales template SQL respects explicit deny", async () => {
  await expect(
    subject(
      async (tx) => {
        await selectTemplate(tx, templateId(2));
      },
      { deny: true },
    ),
  ).rejects.toThrow();
});
it("sales template SQL isolates another authorized workspace", async () => {
  await expect(
    subject(
      async (tx) => {
        await selectTemplate(tx, templateId(2));
      },
      { workspace: B },
    ),
  ).rejects.toThrow();
});
it("sales template SQL rejects inactive membership", async () => {
  await expect(
    subject(
      async (tx) => {
        await selectTemplate(tx, templateId(2));
      },
      { inactive: true },
    ),
  ).rejects.toThrow();
});
it("sales template SQL refuses a supplier purchasing model through direct writes", async () => {
  await expect(
    subject(async (tx) => {
      await selectTemplate(tx, templateId(3));
    }),
  ).rejects.toThrow("Modelo de compra de fornecedora");
});
it("sales template SQL permits inserting a proposal with a provider template", () =>
  subject(async (tx) => {
    const rows =
      await tx`insert into proposals(id,workspace_id,owner_id,title,body,version,status,locked,proposal_template_id,variables) values(${templateId(80)},${W},${U},'Proposta nova','Conteúdo de venda',1,'draft',false,${templateId(2)},'{}') returning proposal_template_id`;
    expect(rows[0]!.proposal_template_id).toBe(templateId(2));
  }));
it("sales template SQL refuses inserting a proposal with a supplier purchasing template", async () => {
  await expect(
    subject(async (tx) => {
      await tx`insert into proposals(id,workspace_id,owner_id,title,body,version,status,locked,proposal_template_id,variables) values(${templateId(81)},${W},${U},'Compra indevida','Conteúdo indevido',1,'draft',false,${templateId(3)},'{}')`;
    }),
  ).rejects.toThrow("Modelo de compra de fornecedora");
});
it("sales template SQL fails closed for unknown missing and foreign linked audiences", async () => {
  for (const id of [4, 5, 6])
    await expect(
      subject(async (tx) => {
        await selectTemplate(tx, templateId(id));
      }),
    ).rejects.toThrow("Audiência do modelo indisponível");
});
it("sales template SQL refuses a new template hidden by user RLS", async () => {
  await expect(
    subject(
      async (tx) => {
        await selectTemplate(tx, templateId(2));
      },
      { noTemplateView: true },
    ),
  ).rejects.toThrow("Modelo de proposta indisponível");
});
it("sales template SQL refuses a template from another workspace", async () => {
  await expect(
    subject(async (tx) => {
      await selectTemplate(tx, templateId(7));
    }),
  ).rejects.toThrow("Modelo de proposta indisponível");
});
it("sales template SQL preserves manual authoring and the current hidden provider model", () =>
  subject(
    async (tx) => {
      await saveScope(tx);
      await admin(
        tx,
        () => tx`update proposals set proposal_template_id=${templateId(2)} where id=${P}`,
      );
      const changed = scope();
      changed.general.objective = "Escopo atualizado";
      await saveScope(tx, changed);
      expect(
        (await tx`select proposal_template_id from proposals where id=${P}`)[0]!
          .proposal_template_id,
      ).toBe(templateId(2));
    },
    { noTemplateView: true },
  ));
it("sales template SQL preserves unchanged legacy purchasing pointers without rewriting history", () =>
  subject(async (tx) => {
    const row = (
      await tx`update proposals set body='Correção textual do legado' where id=${LEGACY_PURCHASE} returning proposal_template_id,version`
    )[0]!;
    expect(row.proposal_template_id).toBe(templateId(3));
    expect(row.version).toBe(2);
  }));
it("sales template SQL blocks converting legacy purchasing content to structured sales scope", async () => {
  await expect(
    subject(async (tx) => {
      await tx`update proposals set variables=jsonb_build_object('service_scope',${tx.json(scope())}) where id=${LEGACY_PURCHASE}`;
    }),
  ).rejects.toThrow("Modelo de compra de fornecedora");
});
it("sales template SQL blocks publishing a legacy purchasing template as a sales proposal", async () => {
  await expect(
    subject(async (tx) => {
      await tx`update proposals set status='sent',locked=true,sent_at=now() where id=${LEGACY_PURCHASE}`;
    }),
  ).rejects.toThrow("Modelo de compra de fornecedora");
});
it("sales template SQL allows removing a legacy purchasing pointer", () =>
  subject(async (tx) => {
    expect((await selectTemplate(tx, null, LEGACY_PURCHASE)).proposal_template_id).toBeNull();
  }));
it("sales template SQL preserves sealed legacy client responses and document snapshots", () =>
  subject(async (tx) => {
    const before = (
      await tx`select document from proposal_document_versions where proposal_id=${LEGACY_SENT} and version=1`
    )[0]!.document;
    await tx.unsafe("RESET ROLE");
    await tx`select set_config('request.jwt.claims',${JSON.stringify({ role: "service_role" })},true)`;
    await tx.unsafe("SET LOCAL ROLE service_role");
    await tx`update proposals set status='accepted',decided_at=now() where id=${LEGACY_SENT}`;
    expect(
      (
        await tx`select document from proposal_document_versions where proposal_id=${LEGACY_SENT} and version=1`
      )[0]!.document,
    ).toEqual(before);
  }));
it("sales template SQL does not grant direct execution of the private audience guards", () =>
  subject(async (tx) => {
    for (const signature of [
      "proposal_sales_template_visibility_guard()",
      "proposal_sales_template_audience_guard()",
    ])
      expect(
        (
          await tx`select has_function_privilege('authenticated',${signature},'EXECUTE') allowed`
        )[0]!.allowed,
      ).toBe(false);
  }));

it("proposal expiry SQL publishes and seals a draft valid on the current civil day", () =>
  subject(async (tx) => {
    await tx`update proposals set expires_at=((clock_timestamp() AT TIME ZONE 'UTC')::date::timestamp AT TIME ZONE 'UTC') where id=${P}`;
    const result = (await tx`select proposal_publish_with_esign(${P},null,null) result`)[0]!.result;
    expect(result.ok).toBe(true);
    const row = (await tx`select status,locked,sent_at from proposals where id=${P}`)[0]!;
    expect(row.status).toBe("sent");
    expect(row.locked).toBe(true);
    expect(row.sent_at).not.toBeNull();
  }));

it("proposal expiry SQL still rejects a publication expired before the current civil day", async () => {
  await expect(
    subject(async (tx) => {
      await tx.savepoint(async (sp) => {
        await sp`update proposals set expires_at=(((clock_timestamp() AT TIME ZONE 'UTC')::date-1)::timestamp AT TIME ZONE 'UTC') where id=${P}`;
        await sp`select proposal_publish_with_esign(${P},null,null)`;
      });
    }),
  ).rejects.toThrow("A validade da proposta expirou");
});

it("proposal expiry SQL preserves publish denial for missing permission", async () => {
  await expect(
    subject(
      async (tx) => {
        await tx`select proposal_publish_with_esign(${P},null,null)`;
      },
      { keys: false },
    ),
  ).rejects.toThrow();
});

it("proposal expiry SQL preserves publish denial for another workspace", async () => {
  await expect(
    subject(
      async (tx) => {
        await tx`select proposal_publish_with_esign(${P},null,null)`;
      },
      { workspace: B },
    ),
  ).rejects.toThrow();
});

it("proposal expiry SQL preserves publish denial for inactive membership", async () => {
  await expect(
    subject(
      async (tx) => {
        await tx`select proposal_publish_with_esign(${P},null,null)`;
      },
      { inactive: true },
    ),
  ).rejects.toThrow();
});

it("proposal expiry SQL preserves an explicit deny for the sender", async () => {
  await expect(
    subject(async (tx) => {
      await admin(tx, async () => {
        await tx`delete from job_role_permission_overrides where role_id=${R} and permission_key='techsales.proposal_send.manage.workspace'`;
        await tx`insert into job_role_permission_overrides(workspace_id,role_id,permission_key,effect) values(${W},${R},'techsales.proposal_send.manage.workspace','deny')`;
      });
      await tx`select proposal_publish_with_esign(${P},null,null)`;
    }),
  ).rejects.toThrow();
});

it("proposal expiry SQL accepts one public response on the current day and blocks a second", () =>
  subject(async (tx) => {
    await tx`update proposals set expires_at=((clock_timestamp() AT TIME ZONE 'UTC')::date::timestamp AT TIME ZONE 'UTC') where id=${P}`;
    await tx`select proposal_publish_with_esign(${P},null,null)`;
    await tx.unsafe("RESET ROLE");
    await tx`select set_config('request.jwt.claims',${JSON.stringify({ role: "service_role" })},true)`;
    await tx.unsafe("SET LOCAL ROLE service_role");
    await tx`update proposals set public_token='current-day-proposal-token' where id=${P}`;
    const accepted = (
      await tx`select sales_public_decision('proposals','current-day-proposal-token','accept',null) result`
    )[0]!.result;
    expect(accepted.ok).toBe(true);
    expect((await tx`select status from proposals where id=${P}`)[0]!.status).toBe("accepted");
    await expect(
      tx.savepoint(
        async (sp) =>
          sp`select sales_public_decision('proposals','current-day-proposal-token','decline',null)`,
      ),
    ).rejects.toThrow("Proposta indisponível ou já respondida");
  }));

it("proposal expiry SQL keeps public responses blocked before publication and with an invalid token", () =>
  subject(async (tx) => {
    await tx.unsafe("RESET ROLE");
    await tx`select set_config('request.jwt.claims',${JSON.stringify({ role: "service_role" })},true)`;
    await tx.unsafe("SET LOCAL ROLE service_role");
    await tx`update proposals set public_token='draft-proposal-token' where id=${P}`;
    await expect(
      tx.savepoint(
        async (sp) =>
          sp`select sales_public_decision('proposals','draft-proposal-token','accept',null)`,
      ),
    ).rejects.toThrow("Proposta indisponível ou já respondida");
    await expect(
      tx.savepoint(
        async (sp) =>
          sp`select sales_public_decision('proposals','unknown-proposal-token','accept',null)`,
      ),
    ).rejects.toThrow("Proposta indisponível ou já respondida");
  }));

it("proposal expiry SQL keeps a previously expired proposal unavailable for public response", () =>
  subject(async (tx) => {
    await tx.unsafe("RESET ROLE");
    await tx`select set_config('request.jwt.claims',${JSON.stringify({ role: "service_role" })},true)`;
    await tx.unsafe("SET LOCAL ROLE service_role");
    await tx`update proposals set status='sent',locked=true,sent_at=clock_timestamp(),public_token='expired-proposal-token',expires_at=(((clock_timestamp() AT TIME ZONE 'UTC')::date-1)::timestamp AT TIME ZONE 'UTC') where id=${P}`;
    await expect(
      tx.savepoint(
        async (sp) =>
          sp`select sales_public_decision('proposals','expired-proposal-token','accept',null)`,
      ),
    ).rejects.toThrow("Proposta indisponível ou já respondida");
  }));
