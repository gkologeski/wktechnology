import { afterAll, beforeAll, describe, expect, it } from "vitest";
import postgres from "postgres";
import { disposablePostgresStorageArgs } from "../../../tests/fixtures/disposable-postgres-storage";
import { execFileSync } from "node:child_process";
import { chownSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash, randomUUID } from "node:crypto";

// Banco PostgreSQL descartável e local, somente com dados fictícios. Nunca um
// banco configurado ou compartilhado. Usa Docker descartável por padrão;
// PostgreSQL nativo permanece opt-in com os binários explicitamente configurados.
const MIGRATIONS = [
  "drizzle/migrations/0576_migration_p2_private_controls.sql",
  "drizzle/migrations/0577_migration_p2_upload_terminal_proofs.sql",
  "drizzle/migrations/0578_migration_p2_server_routed_uploads.sql",
];
const PG = process.env["TECHERP_PG_BIN"] ?? "";
const native = process.env["TECHERP_NATIVE_PG"] === "1" && PG !== "";
const image = "postgres@sha256:266d3c257594e195b309ae9d1805e54c788f1d7b375f56bf6c367aac6c917e7b";
const container = "techerp-migration-controls-" + randomUUID();
const dockerBinary =
  process.platform === "darwin"
    ? "/Applications/Docker.app/Contents/Resources/bin/docker"
    : "docker";
let dockerEndpoint = "";
const docker = (...args: string[]) =>
  execFileSync(dockerBinary, ["--host", dockerEndpoint, ...args], {
    encoding: "utf8",
    timeout: 90000,
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
const root = process.platform === "linux" && process.getuid?.() === 0;
const pg = (command: string, args: string[]) =>
  root
    ? execFileSync("runuser", ["-u", "nobody", "--", PG + command, ...args], {
        stdio: "pipe",
        timeout: 30000,
      })
    : execFileSync(PG + command, args, { stdio: "pipe", timeout: 30000 });
const sha = (text: string) => createHash("sha256").update(text).digest("hex");

const WS = "aaaaaaaa-0000-4000-8000-00000000000a";
const CONV = "bbbbbbbb-0000-4000-8000-000000000001";
const OTHER_CONV = "bbbbbbbb-0000-4000-8000-000000000002";
const ENR = "cccccccc-0000-4000-8000-000000000001";
const OTHER_ENR = "cccccccc-0000-4000-8000-000000000002";
const PATH_HASH = sha("ws-ficticio/arquivo.png");

let db: ReturnType<typeof postgres>;
let dir = "";
let started = false;
type Json = Record<string, any>;
const one = async (query: string): Promise<Json> => {
  const rows = await db.unsafe(`SELECT (${query}) AS v`);
  return rows[0]!["v"] as Json;
};
const asRole = <T>(role: string, fn: (tx: postgres.TransactionSql) => Promise<T>) =>
  db.begin(async (tx) => {
    await tx.unsafe(`SET LOCAL ROLE ${role}`);
    return fn(tx);
  });
const denied = async (role: string, query: string) => {
  await expect(asRole(role, (tx) => tx.unsafe(query))).rejects.toMatchObject({ code: "42501" });
};

describe("migration P2 private controls (disposable PostgreSQL)", () => {
  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "techerp-migration-p2-"));
    if (native) {
      if (root) chownSync(dir, 65534, 65534);
      pg("initdb", [
        "-D",
        join(dir, "data"),
        "-U",
        "postgres",
        "--auth-local=trust",
        "--auth-host=reject",
        "--no-locale",
        "--encoding=UTF8",
      ]);
      pg("pg_ctl", [
        "-D",
        join(dir, "data"),
        "-l",
        join(dir, "pg.log"),
        "-o",
        "-k " + dir + " -h '' -F",
        "-w",
        "start",
      ]);
      started = true;
      db = postgres({
        host: dir,
        database: "postgres",
        username: "postgres",
        max: 3,
        connect_timeout: 5,
        onnotice: () => {},
      });
    } else {
      dockerEndpoint = execFileSync(
        dockerBinary,
        ["context", "inspect", "--format", "{{.Endpoints.docker.Host}}"],
        { encoding: "utf8", timeout: 10000 },
      ).trim();
      if (!dockerEndpoint.startsWith("unix://"))
        throw Error("Only a local Unix Docker socket is allowed");
      const password = randomUUID() + randomUUID();
      const envFile = join(dir, "postgres.env");
      writeFileSync(envFile, "POSTGRES_DB=postgres\nPOSTGRES_PASSWORD=" + password + "\n", {
        mode: 0o600,
      });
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
      if (!/^127\.0\.0\.1:\d+$/.test(mapped))
        throw Error("Unexpected disposable PostgreSQL binding");
      db = postgres({
        host: "127.0.0.1",
        port: Number(mapped.split(":")[1]),
        database: "postgres",
        username: "postgres",
        password,
        max: 3,
        connect_timeout: 1,
        onnotice: () => {},
      });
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
    }
    await db.unsafe(`
      CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN;
      CREATE ROLE service_role NOLOGIN BYPASSRLS;
      CREATE SCHEMA storage;
      CREATE TABLE storage.objects (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), bucket_id text,
        name text, created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now());
      ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
      CREATE POLICY base ON storage.objects FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);
      GRANT USAGE ON SCHEMA storage TO anon, authenticated;
      GRANT ALL ON storage.objects TO anon, authenticated;
      CREATE TABLE public.cron_run_logs (id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        job_name text NOT NULL, started_at timestamptz NOT NULL DEFAULT now(),
        finished_at timestamptz, status text NOT NULL DEFAULT 'running');
      CREATE TABLE public.workspaces (id uuid PRIMARY KEY, name text);
      CREATE TABLE public.sdr_enrollments (id uuid PRIMARY KEY, workspace_id uuid, status text);
      CREATE TABLE public.whatsapp_conversations (id uuid PRIMARY KEY, workspace_id uuid,
        sdr_enrollment_id uuid, note text);
      CREATE TABLE public.whatsapp_messages (id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        workspace_id uuid, conversation_id uuid, raw jsonb);
      CREATE TABLE public.sdr_turn_jobs (id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        workspace_id uuid, enrollment_id uuid, status text);
      CREATE TABLE public.sdr_actions (id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        workspace_id uuid, enrollment_id uuid, status text);
    `);
    for (const file of MIGRATIONS) await db.unsafe(readFileSync(file, "utf8"));
    await db.unsafe(`
      INSERT INTO public.workspaces VALUES ('${WS}', 'Workspace fictício');
      INSERT INTO public.sdr_enrollments VALUES ('${ENR}', '${WS}', 'paused'), ('${OTHER_ENR}', '${WS}', 'active');
      INSERT INTO public.whatsapp_conversations VALUES ('${CONV}', '${WS}', '${ENR}', 'fictícia'),
        ('${OTHER_CONV}', '${WS}', '${OTHER_ENR}', 'fora do perfil');
      INSERT INTO public.whatsapp_messages (workspace_id, conversation_id, raw)
        SELECT '${WS}', '${CONV}', jsonb_build_object('n', g, 'texto', 'ação fictícia') FROM generate_series(1, 14) g;
      INSERT INTO public.whatsapp_messages (workspace_id, conversation_id, raw)
        SELECT '${WS}', '${OTHER_CONV}', '{}'::jsonb FROM generate_series(1, 3);
      INSERT INTO public.sdr_turn_jobs (workspace_id, enrollment_id, status)
        SELECT '${WS}', '${ENR}', (ARRAY['sent','failed','skipped','discarded'])[1 + g % 4] FROM generate_series(1, 9) g;
      INSERT INTO public.sdr_actions (workspace_id, enrollment_id, status)
        SELECT '${WS}', '${ENR}', 'success' FROM generate_series(1, 6);
    `);
  }, 120000);

  afterAll(async () => {
    try {
      await db?.end({ timeout: 2 });
    } finally {
      try {
        if (started) {
          if (native) pg("pg_ctl", ["-D", join(dir, "data"), "-m", "immediate", "stop"]);
          else docker("rm", "-f", "-v", container);
        }
      } finally {
        if (dir) rmSync(dir, { recursive: true, force: true });
      }
    }
  });

  it("both controls start disabled", async () => {
    const barrier = await one("migration_private.barrier_state()");
    const transfer = await one("migration_private.transfer_state()");
    expect(barrier["effective"]).toBe("open");
    expect(barrier["version"]).toBe(0);
    expect(transfer["enabled"]).toBe(false);
    expect(transfer["manifest_rows"]).toEqual({});
  });

  it("administrative control and private tables are denied to every client role", async () => {
    for (const role of ["anon", "authenticated", "service_role"]) {
      await denied(role, "SELECT migration_private.barrier_activate(10)");
      await denied(role, "SELECT migration_private.barrier_deactivate()");
      await denied(role, "SELECT migration_private.barrier_seal()");
      await denied(role, "SELECT migration_private.barrier_state()");
      await denied(role, "SELECT migration_private.transfer_manifest_seal()");
      await denied(role, "SELECT migration_private.transfer_arm(5)");
      await denied(role, "SELECT migration_private.transfer_state()");
      await denied(role, "SELECT migration_private.transfer_snapshot()");
      await denied(role, "SELECT * FROM migration_private.write_admissions");
      await denied(role, "SELECT * FROM migration_private.transfer_manifest");
    }
    for (const role of ["anon", "authenticated"]) {
      await denied(
        role,
        `SELECT public.migration_p2_admit('media_signed_url','create','b','${PATH_HASH}',7200)`,
      );
      await denied(role, "SELECT public.migration_p2_job_begin('demo-tick')");
      await denied(role, "SELECT public.migration_p2_gate()");
      await denied(role, "SELECT public.migration_p2_transfer_claim()");
    }
  });

  it("while disabled, uploads, admissions and jobs work as before", async () => {
    await asRole("authenticated", (tx) =>
      tx.unsafe("INSERT INTO storage.objects (bucket_id, name) VALUES ('b', 'direto/aberto.txt')"),
    );
    const admitted = await asRole("service_role", (tx) =>
      tx.unsafe(
        `SELECT public.migration_p2_admit('media_signed_url','create','b','${PATH_HASH}',7200) AS v`,
      ),
    );
    expect(admitted[0]!["v"]["admitted"]).toBe(true);
    const job = await asRole("service_role", (tx) =>
      tx.unsafe("SELECT public.migration_p2_job_begin('demo-tick') AS v"),
    );
    expect(job[0]!["v"]["admitted"]).toBe(true);
    const unknown = await one(
      `public.migration_p2_admit('direct_upload_browser','create','b','${PATH_HASH}',7200)`,
    );
    expect(unknown).toMatchObject({ admitted: false, reason: "unknown_writer" });
  });

  it("p2 service role admits one durable server write per request id while the barrier is open", async () => {
    const REQ = "eeeeeeee-0000-4000-8000-000000000001";
    const HASH = sha("ws-ficticio/pessoa/documento.pdf");
    const admit = async (request: string, hash = HASH, writer = "people_signed_url", ttl = 900) =>
      (
        await asRole("service_role", (tx) =>
          tx.unsafe(
            `SELECT public.migration_p2_admit_server('${request}', '${writer}', 'create', 'docs', '${hash}', ${ttl}) AS v`,
          ),
        )
      )[0]!["v"] as Json;
    const first = await admit(REQ);
    expect(first).toMatchObject({ admitted: true, version: 0 });
    expect(await admit(REQ)).toEqual({
      admitted: false,
      reason: "duplicate_request",
      state: "admitted",
      same_binding: true,
    });
    expect(await admit(REQ, sha("outro"))).toMatchObject({
      reason: "duplicate_request",
      same_binding: false,
    });
    expect(
      await admit("eeeeeeee-0000-4000-8000-000000000002", HASH, "people_signed_url", 7200),
    ).toEqual({ admitted: false, reason: "invalid_request" });
    const rows = await db.unsafe(
      `SELECT transport, request_id::text AS r, state FROM migration_private.write_admissions WHERE id = '${first["admission_id"]}'`,
    );
    expect(rows[0]).toMatchObject({ transport: "server", r: REQ, state: "admitted" });
    // Neither kind of admission starts the coverage clock: only the operator declares it.
    const clock = await db.unsafe(
      "SELECT count(*)::int AS n FROM migration_private.writers WHERE put_ttl IS NOT NULL AND covered_since IS NOT NULL",
    );
    expect(clock[0]!["n"]).toBe(0);
  });

  it("p2 server write admission is denied to anon and authenticated callers", async () => {
    const call = `SELECT public.migration_p2_admit_server('eeeeeeee-0000-4000-8000-000000000003', 'media_signed_url', 'create', 'b', '${PATH_HASH}', 900)`;
    for (const role of ["anon", "authenticated"]) await denied(role, call);
    for (const role of ["anon", "authenticated", "service_role"])
      await denied(role, "SELECT migration_private.barrier_open_admissions()");
    expect(
      (
        await db.unsafe(
          "SELECT count(*)::int AS n FROM migration_private.write_admissions WHERE request_id = 'eeeeeeee-0000-4000-8000-000000000003'",
        )
      )[0]!["n"],
    ).toBe(0);
  });

  it("p2 writers without ledger coverage cannot be admitted by the server path", async () => {
    for (const writer of [
      "privileged_upload_server",
      "direct_upload_browser",
      "auth_service",
      "inexistente",
    ]) {
      const rows = await asRole("service_role", (tx) =>
        tx.unsafe(
          `SELECT public.migration_p2_admit_server(gen_random_uuid(), '${writer}', 'create', 'b', '${PATH_HASH}', 900) AS v`,
        ),
      );
      expect(rows[0]!["v"]).toEqual({ admitted: false, reason: "unknown_writer" });
    }
  });

  it("p2 terminal receipt bound to another request, object or operation is refused", async () => {
    const REQ = "eeeeeeee-0000-4000-8000-000000000001";
    const HASH = sha("ws-ficticio/pessoa/documento.pdf");
    const id = (
      await db.unsafe(
        `SELECT id FROM migration_private.write_admissions WHERE request_id = '${REQ}'`,
      )
    )[0]!["id"] as string;
    const RECEIPT = sha("storage-accept:v1|create|objeto-ficticio");
    const proof = async (over: Record<string, string> = {}) => {
      const a = { request: REQ, bucket: "docs", hash: HASH, outcome: "completed", ...over };
      const rows = await asRole("service_role", (tx) =>
        tx.unsafe(
          `SELECT public.migration_p2_upload_proof('${id}', '${a.request}', 'people_signed_url', 'create', '${a.bucket}', '${a.hash}', 0, '${a.outcome}', '${RECEIPT}') AS v`,
        ),
      );
      return rows[0]!["v"] as Json;
    };
    const complete = async (state: string) =>
      (
        await asRole("service_role", (tx) =>
          tx.unsafe(`SELECT public.migration_p2_complete('${id}', '${state}') AS v`),
        )
      )[0]!["v"];
    expect(await proof({ request: "eeeeeeee-0000-4000-8000-00000000000f" })).toEqual({
      recorded: false,
      reason: "binding_mismatch",
    });
    expect(await proof({ bucket: "outro" })).toEqual({
      recorded: false,
      reason: "binding_mismatch",
    });
    expect(await proof({ hash: sha("outro") })).toEqual({
      recorded: false,
      reason: "binding_mismatch",
    });
    for (const outcome of ["replaced", "deleted", "voided"])
      expect(await proof({ outcome })).toEqual({
        recorded: false,
        reason: "no_trusted_receipt_for_outcome",
      });
    // Without a stored receipt nothing closes the admission.
    expect(await complete("completed")).toBe(false);
    expect(await proof()).toEqual({ recorded: true, idempotent: false });
    expect(await proof()).toEqual({ recorded: true, idempotent: true });
    expect(await complete("failed")).toBe(false);
    expect(await complete("completed")).toBe(true);
    // A removal is closed the same way, by its own definitive answer.
    const DEL = "eeeeeeee-0000-4000-8000-000000000004";
    const del = (
      await asRole("service_role", (tx) =>
        tx.unsafe(
          `SELECT public.migration_p2_admit_server('${DEL}', 'people_signed_url', 'delete', 'docs', '${HASH}', 900) AS v`,
        ),
      )
    )[0]!["v"] as Json;
    const closeDelete = async (outcome: string) =>
      (
        await asRole("service_role", (tx) =>
          tx.unsafe(
            `SELECT public.migration_p2_upload_proof('${del["admission_id"]}', '${DEL}', 'people_signed_url', 'delete', 'docs', '${HASH}', 0, '${outcome}', '${sha("storage-accept:v1|delete|1")}') AS v`,
          ),
        )
      )[0]!["v"] as Json;
    expect(await closeDelete("completed")).toMatchObject({ recorded: false });
    expect(await closeDelete("deleted")).toMatchObject({ recorded: true });
    const done = await asRole("service_role", (tx) =>
      tx.unsafe(`SELECT public.migration_p2_complete('${del["admission_id"]}', 'deleted') AS v`),
    );
    expect(done[0]!["v"]).toBe(true);
    expect(await one("migration_private.barrier_open_admissions()")).toMatchObject({
      open_by_transport: { signed_url: 1 },
      signed_link_writers_without_declared_end: 5,
    });
  });

  it("p2 closing waits for an admission in progress and a closed barrier admits nothing", async () => {
    const REQ = "eeeeeeee-0000-4000-8000-000000000005";
    let activated = false;
    let closing: Promise<Json> = Promise.resolve({});
    await db.begin(async (tx) => {
      await tx.unsafe("SET LOCAL ROLE service_role");
      const rows = await tx.unsafe(
        `SELECT public.migration_p2_admit_server('${REQ}', 'sdr_signed_url', 'create', 'b', '${PATH_HASH}', 900) AS v`,
      );
      expect(rows[0]!["v"]["admitted"]).toBe(true);
      closing = one("migration_private.barrier_activate(5)").then((v) => {
        activated = true;
        return v;
      });
      await new Promise((resolve) => setTimeout(resolve, 400));
      // The closing cannot overtake the admission that is still being recorded.
      expect(activated).toBe(false);
    });
    expect((await closing)["ok"]).toBe(true);
    const open = await db.unsafe(
      `SELECT state FROM migration_private.write_admissions WHERE request_id = '${REQ}'`,
    );
    expect(open[0]!["state"]).toBe("admitted");
    const refused = await asRole("service_role", (tx) =>
      tx.unsafe(
        `SELECT public.migration_p2_admit_server(gen_random_uuid(), 'sdr_signed_url', 'create', 'b', '${PATH_HASH}', 900) AS v`,
      ),
    );
    expect(refused[0]!["v"]).toMatchObject({ admitted: false, reason: "barrier_active" });
    // The write in flight stays open (and would block a seal) until its own receipt arrives.
    expect(await one("migration_private.barrier_open_admissions()")).toMatchObject({
      open_by_transport: { signed_url: 1, server: 1 },
    });
    // Test cleanup only, by the database owner, so the later cases keep their counts.
    await db.unsafe(`DELETE FROM migration_private.write_admissions WHERE request_id = '${REQ}'`);
    expect((await one("migration_private.barrier_deactivate()"))["ok"]).toBe(true);
  });

  it("activation is capped at 60 minutes and never extends", async () => {
    expect((await one("migration_private.barrier_activate(61)"))["ok"]).toBe(false);
    expect((await one("migration_private.barrier_activate(0)"))["ok"]).toBe(false);
    expect((await one("migration_private.barrier_activate(60)"))["ok"]).toBe(true);
    expect(await one("migration_private.barrier_activate(60)")).toMatchObject({
      ok: false,
      reason: "already_active_no_extension",
    });
    const window = await db.unsafe(
      "SELECT extract(epoch FROM (expires_at - activated_at)) AS s FROM migration_private.write_barrier",
    );
    expect(Number(window[0]!["s"])).toBe(3600);
    await expect(
      db.unsafe(
        "UPDATE migration_private.write_barrier SET expires_at = activated_at + interval '61 minutes'",
      ),
    ).rejects.toMatchObject({ code: "23514" });
  });

  it("while active, writes are refused and reads keep working", async () => {
    await expect(
      asRole("authenticated", (tx) =>
        tx.unsafe(
          "INSERT INTO storage.objects (bucket_id, name) VALUES ('b', 'direto/fechado.txt')",
        ),
      ),
    ).rejects.toMatchObject({ code: "42501" });
    const removed = await asRole("authenticated", (tx) =>
      tx.unsafe("DELETE FROM storage.objects RETURNING id"),
    );
    expect(removed.length).toBe(0);
    const read = await asRole("authenticated", (tx) =>
      tx.unsafe("SELECT count(*)::int AS n FROM storage.objects"),
    );
    expect(read[0]!["n"]).toBe(1);
    expect(
      await one(`public.migration_p2_admit('media_signed_url','create','b','${PATH_HASH}',7200)`),
    ).toMatchObject({ admitted: false, reason: "barrier_active" });
    expect(await one("public.migration_p2_job_begin('demo-tick')")).toMatchObject({
      admitted: false,
      reason: "barrier_active",
    });
    expect((await db.unsafe("SELECT public.migration_p2_gate() AS v"))[0]!["v"]).toBe(false);
  });

  it("refuses to seal without coverage and never takes presence, expiry or a client word as proof", async () => {
    expect(await one("migration_private.barrier_seal()")).toMatchObject({
      sealed: false,
      reason: "coverage_required",
    });
    // Fictitious world where every writer has ledger coverage older than any link.
    await db.unsafe(
      "UPDATE migration_private.writers SET coverage = 'ledger', covered_since = now() - interval '3 hours'",
    );
    const blockers = {
      uncovered_writers: 0,
      old_put_risk_writers: 0,
      admissions_without_terminal_proof: 1,
      jobs_without_terminal_proof: 1,
    };
    expect((await one("migration_private.barrier_seal()"))["blockers"]).toEqual(blockers);
    const open = await db.unsafe(
      "SELECT id FROM migration_private.write_admissions WHERE state = 'admitted'",
    );
    const id = open[0]!["id"] as string;
    // The object showing up, or the link expiring, proves nothing.
    await db.unsafe(
      "INSERT INTO storage.objects (bucket_id, name) VALUES ('b', 'ws-ficticio/arquivo.png')",
    );
    await db.unsafe(
      `UPDATE migration_private.write_admissions SET valid_until = now() - interval '1 day' WHERE id = '${id}'`,
    );
    expect((await one("migration_private.barrier_seal()"))["blockers"]).toEqual(blockers);
    expect(await one(`migration_private.barrier_void('${id}')`)).toEqual({
      voided: false,
      reason: "terminal_proof_required",
    });
    for (const state of ["completed", "failed"]) {
      const done = await asRole("service_role", (tx) =>
        tx.unsafe(`SELECT public.migration_p2_complete('${id}', '${state}') AS v`),
      );
      expect(done[0]!["v"]).toBe(false);
    }
    expect((await one("migration_private.barrier_state()"))["admissions"]).toEqual({
      admitted: 1,
      completed: 1,
      deleted: 1,
    });
  });

  it("accepts one bound terminal receipt per admission, idempotently, from the server only", async () => {
    const id = (
      await db.unsafe("SELECT id FROM migration_private.write_admissions WHERE state = 'admitted'")
    )[0]!["id"] as string;
    const REQ = "dddddddd-0000-4000-8000-000000000001";
    const RECEIPT = sha("storage-refusal:v1|400|InvalidKey");
    const proof = async (over: Record<string, string | number> = {}) => {
      const a = {
        admission: id,
        request: REQ,
        writer: "media_signed_url",
        bucket: "b",
        hash: PATH_HASH,
        version: 0,
        outcome: "failed",
        receipt: RECEIPT,
        ...over,
      };
      const rows = await asRole("service_role", (tx) =>
        tx.unsafe(
          `SELECT public.migration_p2_upload_proof('${a.admission}', '${a.request}', '${a.writer}', 'create', '${a.bucket}', '${a.hash}', ${a.version}, '${a.outcome}', '${a.receipt}') AS v`,
        ),
      );
      return rows[0]!["v"] as Json;
    };
    const call = `SELECT public.migration_p2_upload_proof('${id}', '${REQ}', 'media_signed_url', 'create', 'b', '${PATH_HASH}', 0, 'failed', '${RECEIPT}')`;
    for (const role of ["anon", "authenticated"]) {
      await denied(role, call);
      await denied(role, `SELECT public.migration_p2_complete('${id}', 'failed')`);
    }
    for (const role of ["anon", "authenticated", "service_role"]) {
      await denied(role, "SELECT * FROM migration_private.upload_terminal_proofs");
      await denied(
        role,
        "SELECT migration_private.upload_proven(a, 'failed') FROM (SELECT NULL::migration_private.write_admissions AS a) x",
      );
      await denied(role, "SELECT migration_private.barrier_reconcile()");
      await denied(role, `SELECT migration_private.barrier_void('${id}')`);
    }
    // A finished browser upload has no trusted receipt: refused, whatever the caller says.
    expect(await proof({ outcome: "completed" })).toEqual({
      recorded: false,
      reason: "no_trusted_receipt_for_outcome",
    });
    expect(await proof({ outcome: "voided" })).toMatchObject({ recorded: false });
    // The receipt must match the admission: object, bucket, writer and version.
    const mismatches: Array<Record<string, string | number>> = [
      { bucket: "outro" },
      { hash: sha("outro") },
      { writer: "sdr_signed_url" },
      { version: 1 },
    ];
    for (const wrong of mismatches)
      expect(await proof(wrong)).toEqual({ recorded: false, reason: "binding_mismatch" });
    expect(await proof({ receipt: "x" })).toEqual({ recorded: false, reason: "invalid_request" });
    expect(await proof()).toEqual({ recorded: true, idempotent: false });
    expect(await proof()).toEqual({ recorded: true, idempotent: true });
    expect(await proof({ receipt: sha("outra resposta") })).toEqual({
      recorded: false,
      reason: "conflicting_receipt",
    });
    // The same request cannot close a second admission.
    const other = (
      await db.unsafe(
        `INSERT INTO migration_private.write_admissions (writer, operation, barrier_version, bucket, object_hash, admitted_at, valid_until)
         VALUES ('sdr_signed_url', 'create', 0, 'b', '${sha("ws-ficticio/outro.png")}', now() - interval '1 minute', now() + interval '2 hours') RETURNING id`,
      )
    )[0]!["id"] as string;
    expect(
      await proof({
        admission: other,
        writer: "sdr_signed_url",
        hash: sha("ws-ficticio/outro.png"),
      }),
    ).toEqual({ recorded: false, reason: "receipt_reused" });
    // The terminal state must be the one the receipt proves.
    const complete = async (state: string) =>
      (
        await asRole("service_role", (tx) =>
          tx.unsafe(`SELECT public.migration_p2_complete('${id}', '${state}') AS v`),
        )
      )[0]!["v"];
    expect(await complete("completed")).toBe(false);
    expect(await complete("failed")).toBe(true);
    expect(await complete("failed")).toBe(false);
    expect(await proof()).toEqual({ recorded: true, idempotent: true });
    const state = await one("migration_private.barrier_state()");
    expect(state["admissions"]).toEqual({ admitted: 1, completed: 1, deleted: 1, failed: 1 });
    expect(state["terminal_proofs"]).toEqual({ completed: 1, deleted: 1, failed: 1 });
    expect(state["terminal_admissions_without_proof"]).toBe(0);
    expect(
      (
        await db.unsafe("SELECT count(*)::int AS n FROM migration_private.upload_terminal_proofs")
      )[0]!["n"],
    ).toBe(3);
  });

  it("seals only with a receipt for every admission and re-checks a seal already given", async () => {
    await db.unsafe("UPDATE public.cron_run_logs SET status = 'success', finished_at = now()");
    expect((await one("migration_private.barrier_seal()"))["blockers"]).toMatchObject({
      admissions_without_terminal_proof: 1,
      jobs_without_terminal_proof: 0,
    });
    // A link issued before the change has no receipt for a finished upload: even a
    // row written by the database owner does not close it (old links are never presumed done).
    await db.unsafe(
      `INSERT INTO migration_private.upload_terminal_proofs (admission_id, request_id, writer, operation, bucket, object_hash, barrier_version, proof_sha256, outcome, finished_at)
       SELECT a.id, gen_random_uuid(), a.writer, a.operation, a.bucket, a.object_hash, a.barrier_version, '${"e".repeat(64)}', 'completed', clock_timestamp()
       FROM migration_private.write_admissions a WHERE a.state = 'admitted'`,
    );
    expect((await one("migration_private.barrier_seal()"))["blockers"]).toMatchObject({
      admissions_without_terminal_proof: 1,
    });
    // Fictitious explicit refusal, standing in for the only receipt such a link can have.
    await db.unsafe(
      "UPDATE migration_private.upload_terminal_proofs SET outcome = 'failed' WHERE proof_sha256 = '" +
        "e".repeat(64) +
        "'",
    );
    const sealed = await one("migration_private.barrier_seal()");
    expect(sealed["sealed"]).toBe(true);
    expect((await one("migration_private.barrier_state()"))["admissions"]).toEqual({
      completed: 1,
      deleted: 1,
      failed: 2,
    });
    expect(await one("migration_private.barrier_seal()")).toEqual(sealed);
    // A terminal state that no receipt backs withdraws the seal.
    await db.unsafe(
      "UPDATE migration_private.write_admissions SET state = 'completed' WHERE state = 'failed' AND transport = 'signed_url'",
    );
    expect(await one("migration_private.barrier_seal()")).toEqual({
      sealed: false,
      reason: "terminal_proof_required",
    });
    expect((await one("migration_private.barrier_state()"))["effective"]).toBe("draining");
    await db.unsafe(
      "UPDATE migration_private.write_admissions a SET state = 'failed' FROM migration_private.upload_terminal_proofs p WHERE p.admission_id = a.id AND p.outcome = 'failed'",
    );
    expect((await one("migration_private.barrier_seal()"))["sealed"]).toBe(true);
    expect((await one("migration_private.barrier_state()"))["effective"]).toBe("sealed");
  });

  it("expires by the database clock, expiry is never a drain, and manual off works", async () => {
    await db.unsafe(
      "UPDATE migration_private.write_barrier SET state = 'draining', sealed_at = NULL, activated_at = now() - interval '50 minutes', expires_at = now() - interval '1 second'",
    );
    expect((await one("migration_private.barrier_state()"))["effective"]).toBe("expired_open");
    expect((await db.unsafe("SELECT public.migration_p2_gate() AS v"))[0]!["v"]).toBe(true);
    expect(await one("migration_private.barrier_seal()")).toMatchObject({
      sealed: false,
      reason: "barrier_not_active",
    });
    expect((await one("migration_private.barrier_activate(5)"))["ok"]).toBe(true);
    expect((await one("migration_private.barrier_deactivate()"))["ok"]).toBe(true);
    expect((await one("migration_private.barrier_state()"))["effective"]).toBe("open");
    await asRole("authenticated", (tx) =>
      tx.unsafe(
        "INSERT INTO storage.objects (bucket_id, name) VALUES ('b', 'direto/reaberto.txt')",
      ),
    );
    const events = await db.unsafe(
      "SELECT detail::text AS d FROM migration_private.control_events",
    );
    expect(events.map((e) => e["d"]).join(" ")).not.toContain("arquivo");
  });

  it("the transfer stays closed until the manifest is sealed and the control armed", async () => {
    expect(await one("public.migration_p2_transfer_claim()")).toMatchObject({
      claimed: false,
      reason: "not_armed",
    });
    expect(await one("migration_private.transfer_arm(5)")).toMatchObject({
      ok: false,
      reason: "manifest_not_sealed",
    });
  });

  it("seals exactly the fixed set, with one hash per row and no caller selection", async () => {
    const sealed = await one("migration_private.transfer_manifest_seal()");
    expect(sealed).toMatchObject({ ok: true, rows: 32 });
    expect(await one("migration_private.transfer_manifest_seal()")).toMatchObject({
      ok: false,
      reason: "manifest_already_sealed",
    });
    const state = await one("migration_private.transfer_state()");
    expect(state["manifest_rows"]).toEqual({
      whatsapp_conversations: 1,
      whatsapp_messages: 14,
      sdr_enrollments: 1,
      sdr_turn_jobs: 9,
      sdr_actions: 6,
      workspaces: 1,
    });
    expect(state["manifest_still_valid"]).toBe(true);
    expect(state["enabled"]).toBe(false);
    expect(JSON.stringify(state)).not.toContain("fictíci");
    const outside = await db.unsafe(
      `SELECT count(*)::int AS n FROM migration_private.transfer_manifest WHERE row_id = '${OTHER_CONV}'`,
    );
    expect(outside[0]!["n"]).toBe(0);
  });

  it("one armed window yields one integrity-checked package and a data-free receipt", async () => {
    expect((await one("migration_private.transfer_arm(16)"))["ok"]).toBe(false);
    expect((await one("migration_private.transfer_arm(5)"))["ok"]).toBe(true);
    const claim = await one("public.migration_p2_transfer_claim()");
    expect(claim["claimed"]).toBe(true);
    expect(claim["rows"]).toHaveLength(32);
    expect(claim["expires_at"] - claim["issued_at"]).toBe(300);
    for (const row of claim["rows"] as Array<Record<string, string>>)
      expect(sha(row["row_text"]!)).toBe(row["sha256"]);
    expect(await one("public.migration_p2_transfer_claim()")).toMatchObject({
      claimed: false,
      reason: "not_armed",
    });
    // An attempt without a recorded outcome blocks the next one.
    await one("migration_private.transfer_arm(5)");
    expect(await one("public.migration_p2_transfer_claim()")).toMatchObject({
      claimed: false,
      reason: "unresolved_attempt",
    });
    const id = claim["transfer_id"] as string;
    const bad = await db.unsafe(
      `SELECT public.migration_p2_transfer_receipt('${id}', 'accepted', 200, NULL) AS v`,
    );
    expect(bad[0]!["v"]).toBe(false);
    const ok = await db.unsafe(
      `SELECT public.migration_p2_transfer_receipt('${id}', 'accepted', 200, '${"c".repeat(64)}') AS v`,
    );
    expect(ok[0]!["v"]).toBe(true);
    expect(await one("migration_private.transfer_arm(5)")).toMatchObject({
      ok: false,
      reason: "already_accepted",
    });
    expect(await one("migration_private.transfer_reset()")).toMatchObject({ ok: false });
    const stored = await db.unsafe(
      "SELECT row_to_json(a)::text AS t FROM migration_private.transfer_attempts a",
    );
    expect(stored.map((r) => r["t"]).join(" ")).not.toContain("fictíci");
  });

  it("any change to the set after sealing closes the transfer", async () => {
    await db.unsafe("DELETE FROM migration_private.transfer_attempts WHERE id IS NOT NULL");
    await db.unsafe(
      `UPDATE public.whatsapp_messages SET raw = raw || '{"alterada": true}' WHERE id = (SELECT id FROM public.whatsapp_messages WHERE conversation_id = '${CONV}' LIMIT 1)`,
    );
    expect((await one("migration_private.transfer_state()"))["manifest_still_valid"]).toBe(false);
    await one("migration_private.transfer_arm(5)");
    expect(await one("public.migration_p2_transfer_claim()")).toMatchObject({
      claimed: false,
      reason: "manifest_mismatch",
    });
    // Rollback of the preparation, then a 15th message breaks the fixed profile.
    expect((await one("migration_private.transfer_reset()"))["ok"]).toBe(true);
    await db.unsafe(
      `INSERT INTO public.whatsapp_messages (workspace_id, conversation_id, raw) VALUES ('${WS}', '${CONV}', '{}')`,
    );
    expect(await one("migration_private.transfer_manifest_seal()")).toMatchObject({
      ok: false,
      reason: "profile_must_match_exactly_one",
      matches: 0,
    });
  });
});
