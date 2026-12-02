import { afterAll, beforeAll, expect, it } from "vitest";
import type postgres from "postgres";
import {
  setupFraudFixture,
  stopQuoteIssuerFixture,
  fraudSubject,
  db,
  W,
  B,
  U,
  P,
  C,
  F,
} from "../../../tests/fixtures/ats-fraud-permissions";

beforeAll(setupFraudFixture, 120000);
afterAll(stopQuoteIssuerFixture, 30000);
const insert = (tx: postgres.TransactionSql, workspace = W, candidate = C[0], owner = U) =>
  tx`insert into ats_candidate_flags(workspace_id,owner_id,candidate_id) values(${workspace},${owner},${candidate}) returning id`;
async function denied(tx: postgres.TransactionSql) {
  await expect(tx.savepoint((sp) => insert(sp))).rejects.toMatchObject({ code: "42501" });
  expect(
    await tx`update ats_candidate_flags set resolved=true where id=${F[0]} returning id`,
  ).toEqual([]);
  expect(await tx`delete from ats_candidate_flags where id=${F[0]} returning id`).toEqual([]);
  await tx`reset role`;
  expect((await tx`select count(*)::int n from ats_candidate_flags`)[0].n).toBe(5);
  expect((await tx`select resolved from ats_candidate_flags where id=${F[0]}`)[0].resolved).toBe(
    false,
  );
}

it("fraud SQL demonstrates legacy owner bypass without any fraud permission before 0524", () =>
  fraudSubject(
    async (tx) => {
      expect((await tx`select id from ats_candidate_flags order by id`).map((r) => r.id)).toEqual([
        F[0],
        F[4],
      ]);
    },
    { missing: true, baseline: true },
  ));

it("fraud SQL permits active authorized workspace CRUD while retaining restrictive policies", () =>
  fraudSubject(async (tx) => {
    expect((await tx`select id from ats_candidate_flags order by id`).map((r) => r.id)).toEqual(
      F.slice(0, 3),
    );
    const [created] = await insert(tx);
    expect(
      await tx`update ats_candidate_flags set resolved=true where id=${F[1]} returning id`,
    ).toHaveLength(1);
    expect(
      await tx`delete from ats_candidate_flags where id=${created.id} returning id`,
    ).toHaveLength(1);
    expect(
      (
        await tx`select count(*)::int n from pg_policies where tablename='ats_candidate_flags' and policyname='fixture_workspace_restrict' and permissive='RESTRICTIVE'`
      )[0].n,
    ).toBe(1);
  }));

it("fraud SQL denies a member without fraud keys despite candidate visibility", () =>
  fraudSubject(
    async (tx) => {
      expect(await tx`select id from ats_candidate_flags`).toEqual([]);
      await denied(tx);
    },
    { missing: true },
  ));

it("fraud SQL makes explicit deny prevail over granted permission-set keys", () =>
  fraudSubject(
    async (tx) => {
      expect(await tx`select id from ats_candidate_flags`).toEqual([]);
      await denied(tx);
    },
    { deny: true },
  ));

it("fraud SQL denies another workspace even with valid keys and membership in both", () =>
  fraudSubject(
    async (tx) => {
      expect((await tx`select id from ats_candidate_flags`).map((r) => r.id)).toEqual([F[3]]);
      await denied(tx);
    },
    { foreign: true },
  ));

it("fraud SQL denies an inactive administrator including all writes", () =>
  fraudSubject(
    async (tx) => {
      expect(await tx`select id from ats_candidate_flags`).toEqual([]);
      await denied(tx);
    },
    { inactive: true },
  ));

it("fraud SQL own scope does not expose or edit another author's flag", () =>
  fraudSubject(
    async (tx) => {
      expect((await tx`select id from ats_candidate_flags`).map((r) => r.id)).toEqual([F[0]]);
      expect(
        await tx`update ats_candidate_flags set resolved=true where id=${F[1]} returning id`,
      ).toEqual([]);
      expect(
        await tx`update ats_candidate_flags set resolved=true where id=${F[0]} returning id`,
      ).toHaveLength(1);
    },
    { scope: "own" },
  ));

it("fraud SQL team scope includes real workspace peers and excludes unrelated authors", () =>
  fraudSubject(
    async (tx) => {
      expect((await tx`select id from ats_candidate_flags order by id`).map((r) => r.id)).toEqual([
        F[0],
        F[1],
      ]);
      expect(
        await tx`update ats_candidate_flags set resolved=true where id=${F[1]} returning id`,
      ).toHaveLength(1);
      expect(
        await tx`update ats_candidate_flags set resolved=true where id=${F[2]} returning id`,
      ).toEqual([]);
    },
    { scope: "team" },
  ));

it("fraud SQL requires actual candidate visibility and matching candidate tenant", () =>
  fraudSubject(
    async (tx) => {
      expect((await tx`select id from ats_candidate_flags`).map((r) => r.id)).toEqual([F[0]]);
      await expect(tx.savepoint((sp) => insert(sp, W, C[1]))).rejects.toMatchObject({
        code: "42501",
      });
      await expect(tx.savepoint((sp) => insert(sp, W, C[3]))).rejects.toMatchObject({
        code: "42501",
      });
      await expect(tx.savepoint((sp) => insert(sp, W, C[0], P))).rejects.toMatchObject({
        code: "42501",
      });
    },
    { candidateOwn: true },
  ));

it("fraud SQL preserves read-only sessions and uses no new SECURITY DEFINER bypass", async () => {
  await fraudSubject(
    async (tx) => {
      expect(await tx`select id from ats_candidate_flags`).toHaveLength(3);
      await denied(tx);
    },
    { readOnly: true },
  );
  await fraudSubject(async (tx) => {
    expect(
      (
        await tx`select prosecdef from pg_proc where oid='ats_fraud_scope_access(jsonb,uuid,text,uuid)'::regprocedure`
      )[0].prosecdef,
    ).toBe(false);
    expect(
      (
        await tx`select has_function_privilege('anon','ats_fraud_scope_access(jsonb,uuid,text,uuid)','EXECUTE') allowed`
      )[0].allowed,
    ).toBe(false);
  });
  expect(
    (await db`select count(*)::int n from ats_candidate_flags where workspace_id=${B}`)[0].n,
  ).toBe(1);
});
