import { afterAll, beforeAll, expect, it } from "vitest";
import type postgres from "postgres";
import {
  setupQualificationSubject,
  stopQuoteIssuerFixture,
  qualificationSubject,
  db,
  W,
  U,
  L,
  C,
  Q,
  A,
} from "../../../tests/fixtures/qualification-subject";

beforeAll(setupQualificationSubject, 120000);
afterAll(stopQuoteIssuerFixture, 30000);
const insert = (
  tx: postgres.TransactionSql,
  entity = "lead",
  subject = L[0],
  questionnaire = Q[0],
) =>
  tx`insert into prospecting_qualifications(workspace_id,owner_id,entity,entity_id,questionnaire_id) values(${W},${U},${entity},${subject},${questionnaire}) returning id`;
async function denied(tx: postgres.TransactionSql) {
  await expect(tx.savepoint((sp) => insert(sp))).rejects.toMatchObject({ code: "42501" });
  expect(
    await tx`update prospecting_qualifications set decision='qualified' where id=${A[0]} returning id`,
  ).toEqual([]);
  expect(await tx`delete from prospecting_qualifications where id=${A[0]} returning id`).toEqual(
    [],
  );
  await tx`reset role`;
  expect((await tx`select count(*)::int n from prospecting_qualifications`)[0].n).toBe(5);
  expect(
    (await tx`select decision from prospecting_qualifications where id=${A[0]}`)[0].decision,
  ).toBe("pending");
}

it("qualification subject SQL reproduces the legacy foreign-entity link before 0525", () =>
  qualificationSubject(
    async (tx) => {
      expect(await tx`select id from prospecting_qualifications where id=${A[2]}`).toHaveLength(1);
      expect(await insert(tx, "lead", L[2])).toHaveLength(1);
    },
    { baseline: true },
  ));

it("qualification subject SQL permits active authorized lead and contact CRUD", () =>
  qualificationSubject(async (tx) => {
    expect(
      (await tx`select id from prospecting_qualifications order by id`).map((r) => r.id),
    ).toEqual([A[0], A[1], A[4]]);
    const [created] = await insert(tx, "contact", C[0]);
    expect(
      await tx`update prospecting_qualifications set decision='qualified' where id=${created.id} returning id`,
    ).toHaveLength(1);
    expect(
      await tx`delete from prospecting_qualifications where id=${created.id} returning id`,
    ).toHaveLength(1);
  }));

it("qualification subject SQL denies missing qualification keys before reads or writes", () =>
  qualificationSubject(
    async (tx) => {
      expect(await tx`select id from prospecting_qualifications`).toEqual([]);
      await denied(tx);
    },
    { missing: true },
  ));

it("qualification subject SQL respects explicit deny over granted permission sets", () =>
  qualificationSubject(
    async (tx) => {
      expect(await tx`select id from prospecting_qualifications`).toEqual([]);
      await denied(tx);
    },
    { deny: true },
  ));

it("qualification subject SQL denies another selected workspace despite valid keys", () =>
  qualificationSubject(
    async (tx) => {
      expect(await tx`select id from prospecting_qualifications`).toEqual([]);
      await denied(tx);
    },
    { foreign: true },
  ));

it("qualification subject SQL denies inactive administrators with otherwise valid keys", () =>
  qualificationSubject(
    async (tx) => {
      expect(await tx`select id from prospecting_qualifications`).toEqual([]);
      await denied(tx);
    },
    { inactive: true },
  ));

it("qualification subject SQL cannot bypass own scope through an owned qualification", () =>
  qualificationSubject(
    async (tx) => {
      expect(
        (await tx`select id from prospecting_qualifications order by id`).map((r) => r.id),
      ).toEqual([A[0], A[4]]);
      await expect(tx.savepoint((sp) => insert(sp, "lead", L[1]))).rejects.toMatchObject({
        code: "42501",
      });
      expect(
        await tx`update prospecting_qualifications set decision='qualified' where id=${A[1]} returning id`,
      ).toEqual([]);
    },
    { subjectOwn: true },
  ));

it("qualification subject SQL rejects foreign, missing or unsupported subject and questionnaire references", () =>
  qualificationSubject(
    async (tx) => {
      for (const [entity, subject, questionnaire] of [
        ["lead", L[2], Q[0]],
        ["contact", C[1], Q[0]],
        ["lead", L[0], Q[1]],
        ["lead", L[0], Q[2]],
        ["company", L[0], Q[0]],
        ["lead", A[0], Q[0]],
      ])
        await expect(
          tx.savepoint((sp) => insert(sp, entity, subject, questionnaire)),
        ).rejects.toMatchObject({ code: "42501" });
      await expect(
        tx.savepoint(
          (sp) => sp`update prospecting_qualifications set entity_id=${L[2]} where id=${A[0]}`,
        ),
      ).rejects.toMatchObject({ code: "42501" });
    },
    { questionnaireOwn: true },
  ));

it("qualification subject SQL retains restrictive source visibility and caller RLS", () =>
  qualificationSubject(async (tx) => {
    await tx`reset role`;
    await tx.unsafe(
      `CREATE POLICY fixture_hidden_subject ON leads AS RESTRICTIVE FOR SELECT TO authenticated USING(id<>'${L[0]}'::uuid)`,
    );
    await tx`set local role authenticated`;
    expect(await tx`select id from prospecting_qualifications where id=${A[0]}`).toEqual([]);
    await expect(tx.savepoint((sp) => insert(sp))).rejects.toMatchObject({ code: "42501" });
    expect(
      (
        await tx`select prosecdef from pg_proc where oid='qualification_subject_access(uuid,text,uuid,uuid)'::regprocedure`
      )[0].prosecdef,
    ).toBe(false);
    expect(
      (
        await tx`select count(*)::int n from pg_policies where tablename='prospecting_qualifications' and permissive='PERMISSIVE'`
      )[0].n,
    ).toBe(4);
  }));

it("qualification subject SQL preserves read-only mode and changes no persisted fixture rows", async () => {
  await qualificationSubject(
    async (tx) => {
      expect(await tx`select id from prospecting_qualifications`).toHaveLength(3);
      await denied(tx);
    },
    { readOnly: true },
  );
  expect((await db`select count(*)::int n from prospecting_qualifications`)[0].n).toBe(5);
});
