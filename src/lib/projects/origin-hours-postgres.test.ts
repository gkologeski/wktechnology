import { afterAll, beforeAll, expect, it } from "vitest";
import type postgres from "postgres";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  setupProjectOriginFixture,
  originBefore,
} from "../../../tests/fixtures/project-origin-postgres";
import {
  cleanupProjectReferencesFixture,
  db,
  W,
  B,
  U,
  O,
  R,
  P,
} from "../../../tests/fixtures/project-references-postgres";

beforeAll(setupProjectOriginFixture, 120000);
afterAll(cleanupProjectReferencesFixture, 30000);
const PROJECT = "techprojects.projects.view.workspace",
  TIME = "techprojects.time_entries.view.";
async function subject(
  fn: (tx: postgres.TransactionSql) => Promise<void>,
  options: { scope?: string; deny?: boolean; foreign?: boolean; inactive?: boolean } = {},
) {
  const rollback = Error("origin fixture rollback");
  try {
    await db.begin(async (tx) => {
      const key = TIME + (options.scope ?? "workspace");
      await tx`insert into permissions(key,module,resource,action,scope) values(${key},'techprojects','time_entries','view',${options.scope ?? "workspace"}) ON CONFLICT DO NOTHING`;
      await tx`insert into job_role_permission_overrides(workspace_id,role_id,permission_key,effect) values(${W},${R},${PROJECT},'grant')`;
      if (options.scope !== "none")
        await tx`insert into job_role_permission_overrides(workspace_id,role_id,permission_key,effect) values(${W},${R},${key},${options.deny ? "deny" : "grant"})`;
      if (options.deny) {
        const set = randomUUID();
        await tx`insert into permission_sets(id,workspace_id,module) values(${set},${W},'techprojects')`;
        await tx`insert into user_permission_sets(user_id,set_id,workspace_id) values(${U},${set},${W})`;
        await tx`insert into permission_set_items(set_id,permission_key) values(${set},${key})`;
      }
      if (options.foreign) await tx`update profiles set active_workspace_id=${B} where id=${U}`;
      if (options.inactive)
        await tx`update workspace_members set status='inactive' where workspace_id=${W} and user_id=${U}`;
      await tx`insert into project_time_entries(workspace_id,project_id,user_id,hours,duration_seconds,entry_date,status,source) values(${W},${P},${U},99,7201,'2026-12-01','locked_import','jibble'),(${W},${P},${O},3,null,'2026-12-02','draft','manual')`;
      if (options.scope === "team")
        await tx`insert into project_members values(${P},${U},${W},'manager')`;
      await tx`select set_config('request.jwt.claims',${JSON.stringify({ sub: U, role: "authenticated", session_id: randomUUID() })},true)`;
      await tx`set local role authenticated`;
      await fn(tx);
      throw rollback;
    });
  } catch (e) {
    if (e !== rollback) throw e;
  }
}
it.each(["own", "team", "workspace"])(
  "origin hours SQL uses caller RLS rather than the definer total for %s",
  (scope) =>
    subject(
      async (tx) => {
        const context = (await tx`select project_delivery_origin(${P}) j`)[0].j;
        expect(context.logged_seconds).toBeNull();
        const summary = (await tx`select project_operational_hours(${P}) j`)[0].j;
        expect(summary.scope).toBe(scope);
        expect(Number(summary.hours) * 3600).toBeCloseTo(scope === "own" ? 7201 : 18001, 5);
        const rows = (
          await tx`select project_hours_grid_read(${P},null,null,null,'',null,'entry_date','asc',100,0,null,'page') j`
        )[0].j;
        expect(rows).toHaveLength(summary.entries);
        expect(
          rows.reduce((sum: number, r: { hours: number }) => sum + Number(r.hours) * 3600, 0),
        ).toBeCloseTo(Number(summary.hours) * 3600, 5);
        await tx`set local role postgres`;
        expect(
          (
            await tx`select hours,duration_seconds,status,source from project_time_entries where user_id=${U}`
          )[0],
        ).toMatchObject({
          hours: "99",
          duration_seconds: "7201",
          status: "locked_import",
          source: "jibble",
        });
      },
      { scope },
    ),
);
it("origin hours SQL allowed reads keep metadata but never carry a privileged hours total", () =>
  subject(async (tx) => {
    expect((await tx`select project_delivery_origin(${P}) j`)[0].j).toMatchObject({
      id: P,
      logged_seconds: null,
    });
    expect((await tx`select project_operational_hours(${P}) j`)[0].j.entries).toBe(2);
  }));
it("origin hours SQL missing permission never exposes the legacy total", () =>
  subject(
    async (tx) => {
      expect((await tx`select project_delivery_origin(${P}) j`)[0].j.logged_seconds).toBeNull();
      await expect(tx`select project_operational_hours(${P})`).rejects.toMatchObject({
        code: "42501",
      });
    },
    { scope: "none" },
  ));
it("origin hours SQL explicit deny wins over a permission set", () =>
  subject(
    async (tx) => {
      expect((await tx`select project_delivery_origin(${P}) j`)[0].j.logged_seconds).toBeNull();
      await expect(tx`select project_operational_hours(${P})`).rejects.toMatchObject({
        code: "42501",
      });
    },
    { deny: true },
  ));
it("origin hours SQL foreign active workspace denies the operational total", () =>
  subject(
    async (tx) => {
      await expect(tx`select project_operational_hours(${P})`).rejects.toMatchObject({
        code: "42501",
      });
    },
    { foreign: true },
  ));
it("origin hours SQL inactive member denies the operational total", () =>
  subject(
    async (tx) => {
      await expect(tx`select project_operational_hours(${P})`).rejects.toMatchObject({
        code: "42501",
      });
    },
    { inactive: true },
  ));
it("origin hours SQL preserves a separate restrictive RLS policy", () =>
  subject(async (tx) => {
    await tx`set local role postgres`;
    await tx.unsafe(
      `CREATE POLICY origin_restrictive_fixture ON project_time_entries AS RESTRICTIVE FOR SELECT TO authenticated USING(user_id='${U}');`,
    );
    await tx`set local role authenticated`;
    expect((await tx`select project_operational_hours(${P}) j`)[0].j.entries).toBe(1);
    expect((await tx`select project_delivery_origin(${P}) j`)[0].j.logged_seconds).toBeNull();
  }));
it("origin hours SQL redaction keeps function identity and refuses definition drift", async () => {
  const before = (
    await db`select oid,proowner,proacl::text acl,prosecdef,provolatile,proconfig,prosrc from pg_proc where oid='project_delivery_origin(uuid)'::regprocedure`
  )[0];
  const old =
    "  SELECT coalesce(sum(public.project_entry_seconds(t.started_at, t.stopped_at, t.duration_minutes, t.hours)), 0) INTO v_seconds\n    FROM public.project_time_entries t WHERE t.project_id = p_project;";
  expect(before).toEqual({
    ...originBefore,
    prosrc: String(originBefore.prosrc).replace(
      old,
      "  v_seconds := NULL; -- Hours require the separate SECURITY INVOKER operational query.",
    ),
  });
  expect(before.prosecdef).toBe(true);
  expect(before.provolatile).toBe("s");
  expect(before.prosrc).not.toContain("FROM public.project_time_entries");
  expect(before.prosrc).toContain("v_seconds := NULL");
  await expect(
    db.unsafe(readFileSync("drizzle/migrations/0566_project_origin_hours_redaction.sql", "utf8")),
  ).rejects.toMatchObject({ code: "P0001" });
  const after = (
    await db`select oid,proowner,proacl::text acl,prosecdef,provolatile,proconfig,prosrc from pg_proc where oid='project_delivery_origin(uuid)'::regprocedure`
  )[0];
  expect(after).toEqual(before);
});
