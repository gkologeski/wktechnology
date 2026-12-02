import { afterAll, beforeAll, expect, it } from "vitest";
import type postgres from "postgres";
import { readFileSync } from "node:fs";
import { salesPublicSelection } from "./sales-client-projection";
import {
  db,
  W,
  B,
  U,
  R,
  E,
  E2,
  INACTIVE,
  FOREIGN,
  D,
  Q,
  ACCEPTED,
  migration,
  setupQuoteIssuerFixture,
  stopQuoteIssuerFixture,
} from "../../../tests/fixtures/quote-legal-entity-write";

beforeAll(setupQuoteIssuerFixture, 120000);
afterAll(stopQuoteIssuerFixture, 30000);

type Options = {
  baseline?: boolean;
  missing?: boolean;
  deny?: boolean;
  foreign?: boolean;
  inactive?: boolean;
};
async function subject(fn: (tx: postgres.TransactionSql) => Promise<void>, options: Options = {}) {
  const rollback = new Error("fixture rollback");
  try {
    await db.begin(async (tx) => {
      if (!options.baseline) {
        await tx`set local role postgres`;
        await tx.unsafe(readFileSync(migration, "utf8"));
        await tx`reset role`;
      }
      if (options.missing)
        await tx`delete from permission_set_items where permission_key in('techsales.quotes.create.workspace','techsales.quotes.update.workspace')`;
      if (options.deny)
        for (const action of ["create", "update"])
          await tx`insert into job_role_permission_overrides(workspace_id,role_id,permission_key,effect) values(${W},${R},${"techsales.quotes." + action + ".workspace"},'deny')`;
      if (options.foreign) await tx`update profiles set active_workspace_id=${B} where id=${U}`;
      if (options.inactive)
        await tx`update workspace_members set status='inactive' where workspace_id=${W} and user_id=${U}`;
      await tx`select set_config('request.jwt.claims',${JSON.stringify({ sub: U, role: "authenticated" })},true)`;
      await tx`set local role authenticated`;
      await fn(tx);
      throw rollback;
    });
  } catch (error) {
    if (error !== rollback) throw error;
  }
}

function create(tx: postgres.TransactionSql, entity = E) {
  const selection = salesPublicSelection("quotes", "*");
  return tx.unsafe(
    `insert into quotes(workspace_id,owner_id,deal_id,legal_entity_id,title,total) values($1,$2,$3,$4,'Cotação sintética',123.45) returning ${selection}`,
    [W, U, D, entity],
  );
}
async function assertUnchanged(tx: postgres.TransactionSql) {
  await tx`reset role`;
  expect((await tx`select legal_entity_id from quotes where id=${Q}`)[0].legal_entity_id).toBe(E);
  expect((await tx`select count(*)::int n from quotes`)[0].n).toBe(2);
}
async function blockedWrite(options: Options) {
  await subject(async (tx) => {
    await expect(tx.savepoint((sp) => create(sp))).rejects.toMatchObject({ code: "42501" });
    expect(await tx`update quotes set legal_entity_id=${E2} where id=${Q} returning id`).toEqual(
      [],
    );
    await assertUnchanged(tx);
  }, options);
}

it("quote issuer SQL reproduces 42501 before 0523 despite valid active-member permissions", async () => {
  await subject(
    async (tx) => {
      expect(
        (
          await tx`select has_column_privilege('authenticated','quotes','legal_entity_id','SELECT') readable,has_column_privilege('authenticated','quotes','legal_entity_id','INSERT') insertable,has_column_privilege('authenticated','quotes','legal_entity_id','UPDATE') updatable`
        )[0],
      ).toEqual({ readable: true, insertable: false, updatable: false });
      await expect(tx.savepoint((sp) => create(sp))).rejects.toMatchObject({
        code: "42501",
        message: "permission denied for table quotes",
      });
      await expect(
        tx.savepoint((sp) => sp`update quotes set legal_entity_id=${E2} where id=${Q}`),
      ).rejects.toMatchObject({ code: "42501" });
      await assertUnchanged(tx);
    },
    { baseline: true },
  );
});

it("quote issuer SQL allows authorized create, update and issuer readback after 0523", async () => {
  await subject(async (tx) => {
    const [created] = await create(tx);
    expect(created).toMatchObject({ legal_entity_id: E, status: "draft" });
    expect(created).not.toHaveProperty("public_token");
    expect(
      (
        await tx`update quotes set legal_entity_id=${E2} where id=${created.id} returning legal_entity_id`
      )[0].legal_entity_id,
    ).toBe(E2);
    expect(
      (await tx`select legal_entity_id from quotes where id=${created.id}`)[0].legal_entity_id,
    ).toBe(E2);
    await tx`reset role`;
    expect(
      (
        await tx`select l.cnpj from quotes q join legal_entities l on l.id=q.legal_entity_id where q.id=${created.id}`
      )[0].cnpj,
    ).toBe("22222222000191");
  });
});

it("quote issuer SQL refuses a member without create or update keys", async () => {
  await expect(blockedWrite({ missing: true })).resolves.toBeUndefined();
});
it("quote issuer SQL makes an explicit deny prevail over granted permission-set keys", async () => {
  await expect(blockedWrite({ deny: true })).resolves.toBeUndefined();
});
it("quote issuer SQL refuses a different selected workspace despite membership in both", async () => {
  await expect(blockedWrite({ foreign: true })).resolves.toBeUndefined();
});
it("quote issuer SQL refuses an inactive member with otherwise valid permission-set keys", async () => {
  await expect(blockedWrite({ inactive: true })).resolves.toBeUndefined();
});

it("quote issuer SQL preserves the accepted-quote CNPJ lock from the current 0470 guard", async () => {
  await subject(async (tx) => {
    await expect(
      tx.savepoint((sp) => sp`update quotes set legal_entity_id=${E2} where id=${ACCEPTED}`),
    ).rejects.toMatchObject({
      code: "23514",
      message: "Cotação aceita não pode ter a empresa prestadora alterada.",
    });
    expect(
      (await tx`select legal_entity_id,status from quotes where id=${ACCEPTED}`)[0],
    ).toMatchObject({ legal_entity_id: E, status: "accepted" });
  });
});

it("quote issuer SQL rejects inactive, missing and foreign-workspace legal entities", async () => {
  await subject(async (tx) => {
    for (const entity of [INACTIVE, FOREIGN, "60000000-0000-4000-8000-000000000099"]) {
      await expect(tx.savepoint((sp) => create(sp, entity))).rejects.toMatchObject({
        code: "23514",
        message: "Empresa (CNPJ) inativa, inexistente ou de outro workspace.",
      });
      await expect(
        tx.savepoint((sp) => sp`update quotes set legal_entity_id=${entity} where id=${Q}`),
      ).rejects.toMatchObject({ code: "23514" });
    }
    await assertUnchanged(tx);
  });
});

it("quote issuer SQL grants only the issuer column and keeps tokens inaccessible", async () => {
  await subject(async (tx) => {
    for (const action of ["SELECT", "INSERT", "UPDATE"]) {
      const [acl] =
        await tx`select has_table_privilege('authenticated','quotes',${action}) table_access,has_column_privilege('authenticated','quotes','legal_entity_id',${action}) issuer_access,has_column_privilege('authenticated','quotes','public_token',${action}) token_access`;
      expect(acl).toEqual({ table_access: false, issuer_access: true, token_access: false });
    }
    await expect(tx.savepoint((sp) => sp`select public_token from quotes`)).rejects.toMatchObject({
      code: "42501",
    });
    await expect(
      tx.savepoint(
        (sp) =>
          sp`insert into quotes(workspace_id,owner_id,legal_entity_id,public_token) values(${W},${U},${E},'forged')`,
      ),
    ).rejects.toMatchObject({ code: "42501" });
    await expect(
      tx.savepoint((sp) => sp`update quotes set public_token='forged' where id=${Q}`),
    ).rejects.toMatchObject({ code: "42501" });
    await assertUnchanged(tx);
  });
});

it("quote issuer SQL executes real SECURITY DEFINER guards without a superuser owner or caller grants", async () => {
  const owners =
    await db`select p.proname,p.prosecdef,r.rolname,r.rolsuper,r.rolbypassrls,has_function_privilege('authenticated',p.oid,'EXECUTE') caller_execute from pg_proc p join pg_roles r on r.oid=p.proowner where p.pronamespace='public'::regnamespace and p.proname in('record_legal_entity_guard','sales_quote_process_guard','sales_row_guard') order by p.proname`;
  expect(owners).toHaveLength(3);
  for (const owner of owners)
    expect(owner).toMatchObject({
      prosecdef: true,
      rolname: "postgres",
      rolsuper: false,
      rolbypassrls: true,
      caller_execute: false,
    });
  await subject(async (tx) => {
    await expect(
      tx.savepoint((sp) => sp`select * from sales_resource_catalog`),
    ).rejects.toMatchObject({ code: "42501" });
    await expect(tx.savepoint((sp) => sp`select * from legal_entities`)).rejects.toMatchObject({
      code: "42501",
    });
    expect((await create(tx))[0].legal_entity_id).toBe(E);
  });
});
