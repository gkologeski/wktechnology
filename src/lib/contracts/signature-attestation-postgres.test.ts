import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import postgres from "postgres";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";

// Disposable local PostgreSQL only; never uses application database credentials.
const container = "techerp-hist-attest-" + randomUUID();
const W = "aaaaaaaa-0000-4000-8000-000000000001";
const B = "aaaaaaaa-0000-4000-8000-000000000002";
const U_REVIEWER = "bbbbbbbb-0000-4000-8000-000000000001";
const U_SIGNER = "bbbbbbbb-0000-4000-8000-000000000002";
const U_SIGNER_2 = "bbbbbbbb-0000-4000-8000-000000000003";
const C = "cccccccc-0000-4000-8000-000000000001";
const L = "dddddddd-0000-4000-8000-000000000001";
const D = "eeeeeeee-0000-4000-8000-000000000001";
const K = "ffffffff-0000-4000-8000-000000000001";
const E = "ffffffff-0000-4000-8000-000000000010";
const FULL_CHECKLIST = {
  pdf_reviewed: true,
  parties_match: true,
  values_and_payment_match: true,
  term_and_scope_match: true,
  no_material_changes: true,
};
const JUSTIFICATION =
  "PDF final do ForSign 803 confrontado com o contrato atual; divergência apenas pela ativação posterior do serviço.";

let db: ReturnType<typeof postgres>;
let started = false;
let endpoint = "";
let localSocket = "";
const localDatabase = "hist_attest_" + randomUUID().replaceAll("-", "");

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
    DO $$ BEGIN CREATE ROLE anon; EXCEPTION WHEN duplicate_object OR unique_violation THEN NULL; END $$;
    DO $$ BEGIN CREATE ROLE authenticated; EXCEPTION WHEN duplicate_object OR unique_violation THEN NULL; END $$;
    DO $$ BEGIN CREATE ROLE service_role; EXCEPTION WHEN duplicate_object OR unique_violation THEN NULL; END $$;
    CREATE SCHEMA auth; CREATE SCHEMA storage; CREATE SCHEMA extensions;
    CREATE EXTENSION pgcrypto WITH SCHEMA extensions;
    CREATE TABLE auth.users(id uuid PRIMARY KEY, email text);
    CREATE TABLE public.workspaces(id uuid PRIMARY KEY);
    CREATE TABLE public.permissions(key text PRIMARY KEY, module text, resource text, action text, scope text, label_pt text, description text, is_system boolean);
    CREATE TABLE public.profiles(id uuid PRIMARY KEY, full_name text, active_workspace_id uuid);
    CREATE TABLE public.workspace_members(workspace_id uuid, user_id uuid, status text);
    CREATE TABLE public.grants(user_id uuid, key text, effect text);
    CREATE TABLE public.contracts(
      id uuid PRIMARY KEY, workspace_id uuid, number text, title text, role text, document_kind text,
      parent_contract_id uuid, hiring_request_origin uuid, deal_id uuid, counterparty_company_id uuid,
      contracting_legal_entity_id uuid, status text, starts_at date, ends_at date,
      total_value numeric, payment_terms jsonb, body_html text
    );
    CREATE TABLE public.companies(id uuid PRIMARY KEY, workspace_id uuid, name text, cnpj text, deleted_at timestamptz);
    CREATE TABLE public.legal_entities(id uuid PRIMARY KEY, workspace_id uuid, active boolean, cnpj text, name text);
    CREATE TABLE public.deals(id uuid PRIMARY KEY, workspace_id uuid, company_id uuid, deleted_at timestamptz);
    CREATE TABLE public.contacts(id uuid PRIMARY KEY, workspace_id uuid, email text);
    CREATE TABLE public.services(id uuid PRIMARY KEY, workspace_id uuid, contract_id uuid, name text, status text, quantity numeric, unit_price numeric, currency text, starts_at date, created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now());
    CREATE TABLE public.contract_drafts(id uuid PRIMARY KEY, workspace_id uuid, deal_id uuid, title text, status text, revision int, client_decided_at timestamptz, client_note text, updated_at timestamptz DEFAULT now());
    CREATE TABLE public.contract_events(id uuid PRIMARY KEY, workspace_id uuid, contract_id uuid, event_type text, created_at timestamptz DEFAULT now());
    CREATE TABLE public.contract_service_signature_anchors(contract_id uuid, workspace_id uuid);
    CREATE TABLE public.hiring_commercial_contracts(contract_id uuid, workspace_id uuid);
    CREATE TABLE public.hiring_contract_evidence(
      id uuid PRIMARY KEY, contract_id uuid, workspace_id uuid, kind text, revoked_at timestamptz,
      contract_hash text, recorded_at timestamptz, file_path text, file_hash text,
      document_id uuid, document_hash text, customer_signer_id uuid, issuer_signer_id uuid,
      signed_on date, reference text, note text, revocation_reason text
    );
    CREATE TABLE public.hiring_signature_events(
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(), workspace_id uuid, contract_id uuid,
      actor_id uuid, kind text, details jsonb, created_at timestamptz DEFAULT now()
    );
    CREATE TABLE public.contract_forsign_operations(
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(), workspace_id uuid, contract_id uuid,
      evidence_id uuid, contract_hash text, operation_id bigint, members jsonb,
      requested_members jsonb, completed_at timestamptz, created_at timestamptz DEFAULT now()
    );
    CREATE TABLE public.contract_signature_participants(
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(), workspace_id uuid, evidence_id uuid, contact_id uuid
    );
    CREATE TABLE storage.objects(bucket_id text, name text, user_metadata jsonb);
    CREATE TABLE public.esign_documents(id uuid, workspace_id uuid, status text, sealed_at timestamptz, completed_at timestamptz, content_hash text, body text, expires_at timestamptz);
    CREATE TABLE public.esign_signers(id uuid, document_id uuid, workspace_id uuid, email text, status text, signed_at timestamptz);
    CREATE TABLE public.ats_offers(esign_document_id uuid);

    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.uid',true),'')::uuid $$;
    CREATE FUNCTION public.is_workspace_member(w uuid,u uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT EXISTS(SELECT 1 FROM public.workspace_members WHERE workspace_id=w AND user_id=u AND status='active') $$;
    CREATE FUNCTION public.user_has_permission(u uuid,w uuid,k text) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT EXISTS(SELECT 1 FROM public.grants WHERE user_id=u AND key=k AND effect='grant') AND NOT EXISTS(SELECT 1 FROM public.grants WHERE user_id=u AND key=k AND effect='deny') $$;
    CREATE FUNCTION public.is_read_only_view() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT coalesce(current_setting('request.ro',true),'false')='true' $$;
    CREATE FUNCTION public.work_record_access(r text,i uuid,a text) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT public.user_has_permission(auth.uid(),null,'techcontracts.contracts.view.workspace') $$;
    CREATE FUNCTION public.hiring_formalization_valid(i uuid) RETURNS boolean LANGUAGE sql AS $$ SELECT false $$;
    CREATE FUNCTION public.hiring_formalization_signed(w uuid,i uuid) RETURNS boolean LANGUAGE sql AS $$ SELECT false $$;
    CREATE FUNCTION public.hiring_contract_fingerprint(k uuid) RETURNS text LANGUAGE sql STABLE AS $$ SELECT encode(extensions.digest(convert_to(body_html,'UTF8'),'sha256'),'hex') FROM public.contracts WHERE id=k $$;
    CREATE FUNCTION public.hiring_contract_signature_reason(k uuid, w uuid, d uuid) RETURNS text LANGUAGE sql STABLE AS $$
      SELECT CASE
        WHEN document_kind = 'amendment' THEN 'Use o contrato principal de prestação ao cliente.'
        ELSE 'Assinatura verificável da versão atual ausente, incompleta, alterada ou revogada.'
      END FROM public.contracts WHERE id = k
    $$;
  `);

  await db.unsafe(
    sqlFunction("drizzle/migrations/0309_hiring_signature_evidence.sql", "hiring_signature_access"),
  );
  await db.unsafe(
    readFileSync("drizzle/migrations/0511_contract_historical_signature_attestation.sql", "utf8"),
  );
  await db.unsafe(
    readFileSync("drizzle/migrations/0512_contract_joint_signer_attestation.sql", "utf8"),
  );
  await db.unsafe(`GRANT USAGE ON SCHEMA public TO authenticated;`);
});

afterAll(async () => {
  await db?.end();
  if (localSocket) {
    const admin = postgres({
      host: localSocket,
      username: "postgres",
      database: "postgres",
      max: 1,
    });
    await admin.unsafe('DROP DATABASE IF EXISTS "' + localDatabase + '" WITH (FORCE)');
    await admin.end();
  }
  if (started) {
    try {
      docker("rm", "-f", container);
    } catch {
      /* container already stopped */
    }
  }
});

async function asUser<T>(userId: string, fn: (tx: typeof db) => Promise<T>, readOnly = false) {
  return db.begin(async (tx) => {
    await tx`SELECT set_config('request.uid', ${userId}, true)`;
    await tx`SELECT set_config('request.ro', ${readOnly ? "true" : "false"}, true)`;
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
      public.legal_entities, public.companies, public.contacts, public.grants,
      public.workspace_members, public.profiles, public.workspaces, auth.users, storage.objects CASCADE;
  `);

  await db`INSERT INTO public.workspaces(id) VALUES (${W}), (${B})`;
  await db`INSERT INTO auth.users(id, email) VALUES
    (${U_REVIEWER}, 'juridico@wktechnology.com.br'),
    (${U_SIGNER}, 'guilherme@wktechnology.com.br'),
    (${U_SIGNER_2}, 'sabrina@wktechnology.com.br')`;
  await db`INSERT INTO public.profiles(id, full_name, active_workspace_id) VALUES
    (${U_REVIEWER}, 'Revisor Jurídico', ${W}),
    (${U_SIGNER}, 'Guilherme Signatário', ${W}),
    (${U_SIGNER_2}, 'Sabrina Signatária', ${W})`;
  await db`INSERT INTO public.workspace_members VALUES
    (${W}, ${U_REVIEWER}, 'active'),
    (${W}, ${U_SIGNER}, 'active'),
    (${W}, ${U_SIGNER_2}, 'active')`;
  await db`INSERT INTO public.grants VALUES
    (${U_REVIEWER}, 'techcontracts.contracts.view.workspace', 'grant'),
    (${U_REVIEWER}, 'techcontracts.signature_evidence.view.workspace', 'grant'),
    (${U_REVIEWER}, 'techcontracts.signature_evidence.attest.workspace', 'grant'),
    (${U_SIGNER}, 'techcontracts.contracts.view.workspace', 'grant'),
    (${U_SIGNER}, 'techcontracts.signature_evidence.view.workspace', 'grant'),
    (${U_SIGNER}, 'techcontracts.signature_evidence.attest.workspace', 'grant'),
    (${U_SIGNER_2}, 'techcontracts.contracts.view.workspace', 'grant'),
    (${U_SIGNER_2}, 'techcontracts.signature_evidence.view.workspace', 'grant'),
    (${U_SIGNER_2}, 'techcontracts.signature_evidence.attest.workspace', 'grant')`;
  await db`INSERT INTO public.companies(id, workspace_id, name, cnpj) VALUES (${C}, ${W}, 'NEXID LTDA', '12.345.678/0001-99')`;
  await db`INSERT INTO public.legal_entities(id, workspace_id, active, cnpj, name) VALUES (${L}, ${W}, true, '11.222.333/0001-81', 'GM Kologeski & Cia Ltda ME')`;
  await db`INSERT INTO public.deals(id, workspace_id, company_id) VALUES (${D}, ${W}, ${C})`;
  await db`INSERT INTO public.contracts(id, workspace_id, number, title, role, document_kind, parent_contract_id, hiring_request_origin, deal_id, counterparty_company_id, contracting_legal_entity_id, status, starts_at, ends_at, total_value, body_html)
    VALUES (${K}, ${W}, 'C-202611-5749', 'Aditivo_NEXID', 'provider', 'amendment', NULL, NULL, ${D}, ${C}, ${L}, 'active', current_date - 5, current_date + 30, 18870, '<p>Versão atual com serviço ativo</p>')`;

  // Historical evidence has a DIFFERENT contract_hash than current body_html fingerprint
  const signedHash = "ed3a3998782f1636eff9f46963890e33d5b485510239c7c36e5504904f267847";
  const fileHash = "f999920a6944a3de7ab854ab91f9d3fa64683608c8d52e73c37b40d8093ca146";
  const filePath = `${W}/${K}/forsign-803.pdf`;
  await db`INSERT INTO public.hiring_contract_evidence(id, contract_id, workspace_id, kind, contract_hash, recorded_at, file_path, file_hash, signed_on, reference, note)
    VALUES (${E}, ${K}, ${W}, 'external', ${signedHash}, now() - interval '10 days', ${filePath}, ${fileHash}, current_date - 10, 'ForSign · operação 803', 'ForSign concluído')`;
  await db`INSERT INTO storage.objects(bucket_id, name, user_metadata) VALUES ('contract-signature-evidence', ${filePath}, ${db.json({ sha256: fileHash })})`;
  await db`INSERT INTO public.contract_forsign_operations(workspace_id, contract_id, evidence_id, contract_hash, operation_id, members, completed_at)
    VALUES (${W}, ${K}, ${E}, ${signedHash}, 803, ${db.json([
      { name: "Guilherme", email: "guilherme@wktechnology.com.br", role: "CONTRATADO" },
      { name: "Sabrina", email: "sabrina@wktechnology.com.br", role: "TESTEMUNHA" },
    ])}, now() - interval '10 days')`;
  await db`INSERT INTO public.services(id, workspace_id, contract_id, name, status, quantity, unit_price, currency, updated_at)
    VALUES (${randomUUID()}, ${W}, ${K}, 'Consultoria Técnica', 'active', 111, 170, 'BRL', now() - interval '9 days')`;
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
  await db`DELETE FROM public.grants WHERE user_id = ${U_REVIEWER} AND key = 'techcontracts.signature_evidence.attest.workspace'`;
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
  await db`INSERT INTO public.grants VALUES (${U_REVIEWER}, 'techcontracts.signature_evidence.attest.workspace', 'deny')`;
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
  ).rejects.toThrow("Sem acesso");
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
  ).rejects.toThrow("Sem acesso");
  await expect(
    asUser(
      U_REVIEWER,
      (tx) =>
        tx`SELECT public.contract_attest_historical_evidence(${W}, ${K}, ${E}, ${"a".repeat(64)}, 'attested', ${tx.json(FULL_CHECKLIST)}, ${JUSTIFICATION}, true)`,
    ),
  ).rejects.toThrow("Sem permissão para atestar evidência histórica");
});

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
