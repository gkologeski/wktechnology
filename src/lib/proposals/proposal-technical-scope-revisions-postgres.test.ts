import { afterAll, beforeAll, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import postgres from "postgres";
import { createProposalTechnicalScopeFixture } from "../../../tests/fixtures/proposal-technical-scope-revisions";
import type { TechnicalScopeFixture } from "../../../tests/fixtures/technical-scope-notifications";

let f: TechnicalScopeFixture;
beforeAll(async () => {
  f = await createProposalTechnicalScopeFixture();
}, 120000);
afterAll(async () => {
  if (f) await f.close();
}, 30000);
type Tx = postgres.TransactionSql;
function anotherFixtureConnection() {
  const options = f.db.options;
  // Only this disposable fixture's socket/port and generated test password.
  // ParsedOptions is not an input Options object (host/port are arrays).
  const password: unknown = options.pass;
  return postgres({
    host: options.host[0],
    port: options.port[0],
    path: options.path,
    database: options.database,
    username: options.user,
    password: typeof password === "string" ? password : undefined,
    ssl: false,
    max: 1,
    connect_timeout: 1,
    onnotice: () => {},
  });
}
async function ready(tx: Tx, commercial = false) {
  const r = await f.create(tx);
  if (!commercial) await f.claims(tx, f.ids.O);
  const next = await f.manage(
    tx,
    r.id,
    r.version,
    commercial ? "respond_commercial" : "respond_technical",
    {
      message: "Escopo concluído com detalhes e critérios verificáveis para revisão.",
      responseScope: f.scope(),
    },
  );
  await f.claims(tx, f.ids.U);
  return next;
}
async function apply(tx: Tx, r: { id: string; version: number }, scope = f.scope()) {
  const [p] =
    await tx`update proposals set variables=variables||${tx.json({ service_scope: scope, technical_scope_apply: { requestId: r.id, responseVersion: r.version } })}::jsonb where id=${f.ids.P} returning version,variables`;
  return p;
}
async function review(tx: Tx) {
  return (await tx`select proposal_technical_scope_review(${f.ids.P}::uuid) result`)[0].result;
}
async function send(tx: Tx) {
  await tx`update proposals set status='sent',locked=true,sent_at=now() where id=${f.ids.P}`;
}

it("technical revision SQL allows authorized source-bound attribution and consumes commands", async () => {
  await f.subject(async (tx) => {
    const r = await ready(tx);
    const p = await apply(tx, r);
    expect(p.version).toBe(2);
    expect(p.variables.technical_scope_apply).toBeUndefined();
    expect(await review(tx)).toMatchObject({
      state: "technical",
      authorKind: "technical",
      actorName: "Comercial",
      sourceActorName: "Técnico",
      requestId: r.id,
      responseVersion: r.version,
      changedFields: [],
    });
    expect(JSON.stringify(await review(tx))).not.toMatch(
      /SALE_FINANCIAL_SECRET|PURCHASE_PRIVATE_SECRET|PROPOSAL_BODY_FINANCIAL_SECRET|987654/,
    );
  });
});
it("technical revision SQL rejects missing technical permission on an application", async () => {
  await expect(
    f.subject(async (tx) => {
      const r = await ready(tx);
      await tx.unsafe("RESET ROLE");
      await tx`delete from job_role_permission_overrides where role_id=${f.ids.R} and permission_key like 'techsales.technical_scope.%'`;
      await f.claims(tx, f.ids.U);
      await apply(tx, r);
    }),
  ).rejects.toMatchObject({ code: "42501" });
});
it("technical revision SQL respects explicit deny on attribution", async () => {
  await expect(
    f.subject(async (tx) => {
      const r = await ready(tx);
      await tx.unsafe("RESET ROLE");
      await tx`update job_role_permission_overrides set effect='deny'where role_id=${f.ids.R} and permission_key='techsales.technical_scope.view.own'`;
      await f.claims(tx, f.ids.U);
      await apply(tx, r);
    }),
  ).rejects.toMatchObject({ code: "42501" });
});
it("technical revision SQL isolates another workspace", async () => {
  await expect(
    f.subject(async (tx) => {
      const r = await ready(tx);
      await tx.unsafe("RESET ROLE");
      await tx`update profiles set active_workspace_id=${f.ids.B} where id=${f.ids.U}`;
      await f.claims(tx, f.ids.U);
      await tx`select proposal_technical_scope_review(${f.ids.P}::uuid)`;
      await apply(tx, r);
    }),
  ).rejects.toMatchObject({ code: "42501" });
});
it("technical revision SQL rejects an inactive member", async () => {
  await expect(
    f.subject(async (tx) => {
      const r = await ready(tx);
      await tx.unsafe("RESET ROLE");
      await tx`update workspace_members set status='inactive'where user_id=${f.ids.U}`;
      await f.claims(tx, f.ids.U);
      await tx`select proposal_technical_scope_review(${f.ids.P}::uuid)`;
      await apply(tx, r);
    }),
  ).rejects.toMatchObject({ code: "42501" });
});
it("technical revision SQL preserves readonly and proposal update restrictions", async () => {
  for (const mode of ["readonly", "missing", "deny"])
    await f.subject(async (tx) => {
      const r = await ready(tx);
      await tx.unsafe("RESET ROLE");
      if (mode === "missing")
        await tx`delete from job_role_permission_overrides where role_id=${f.ids.R} and permission_key='techsales.proposals.update.own'`;
      if (mode === "deny")
        await tx`update job_role_permission_overrides set effect='deny'where role_id=${f.ids.R} and permission_key='techsales.proposals.update.own'`;
      await f.claims(tx, f.ids.U, mode === "readonly");
      if (mode === "readonly") expect(await apply(tx, r)).toBeUndefined();
      else
        await expect(tx.savepoint(async (sp) => apply(sp, r))).rejects.toMatchObject({
          code: "42501",
        });
    });
});
it("technical revision SQL saves a modified first application as pending, never technically validated", async () => {
  await f.subject(async (tx) => {
    const r = await ready(tx),
      scope = f.scope();
    scope.general.objective = "Mudança de entregáveis e escopo";
    await apply(tx, r, scope);
    expect(await review(tx)).toMatchObject({
      state: "requires_review",
      actorName: "Comercial",
      sourceActorName: "Técnico",
      changedFields: ["Escopo técnico geral"],
    });
    await expect(tx.savepoint(send)).rejects.toMatchObject({ code: "42501" });
  });
});
it("technical revision SQL preserves technical provenance across document wording, price and label edits", async () => {
  await f.subject(async (tx) => {
    const r = await ready(tx);
    await apply(tx, r);
    await tx`update proposals set title='Nova redação comercial',body='<p>Condições comerciais revistas</p>',total_amount=900,payment_notes='Novas condições',design_json='{}'where id=${f.ids.P}`;
    await tx.unsafe("RESET ROLE");
    await tx`update quote_line_items set name='Nome exibido revisado',unit_price=42 where id=${f.ids.L1}`;
    await f.claims(tx, f.ids.U);
    expect(await review(tx)).toMatchObject({
      state: "technical",
      requestId: r.id,
      changedFields: [],
    });
  });
});
it("technical revision SQL catches source quantity/unit drift even without a proposal save and blocks sending", async () => {
  for (const field of ["quantity", "unit", "service_catalog_id"])
    await f.subject(async (tx) => {
      const r = await ready(tx);
      await apply(tx, r);
      await tx.unsafe("RESET ROLE");
      if (field === "quantity")
        await tx`update quote_line_items set quantity=171 where id=${f.ids.L1}`;
      if (field === "unit") await tx`update quote_line_items set unit='dias'where id=${f.ids.L1}`;
      if (field === "service_catalog_id")
        await tx`update quote_line_items set service_catalog_id=null where id=${f.ids.L1}`;
      await f.claims(tx, f.ids.U);
      expect(await review(tx)).toMatchObject({ state: "requires_review" });
      if (field === "service_catalog_id")
        await expect(tx.savepoint(send)).rejects.toMatchObject({ code: "23514" });
      else await expect(tx.savepoint(send)).rejects.toMatchObject({ code: "42501" });
    });
});
it("technical revision SQL requires explicit commercial completion and records real authorship", async () => {
  await f.subject(async (tx) => {
    const r = await ready(tx),
      scope = f.scope();
    scope.general.timeline = "20 dias úteis";
    await apply(tx, r, scope);
    await tx`update proposals set variables=variables||'{"technical_scope_commercial_completion":{"reason":"Comercial assumiu a definição técnica após conferência."}}'where id=${f.ids.P}`;
    expect(await review(tx)).toMatchObject({
      state: "commercial",
      actorName: "Comercial",
      sourceActorName: "Técnico",
      requestId: r.id,
    });
    await send(tx);
    await tx.unsafe("RESET ROLE");
    const rows =
      await tx`select * from proposal_technical_scope_changes where proposal_id=${f.ids.P} order by created_at,id`;
    expect(
      rows.some(
        (x) =>
          x.action === "commercial_completed" &&
          x.actor_id === f.ids.U &&
          x.reason.includes("Comercial"),
      ),
    ).toBe(true);
    const [snapshot] =
      await tx`select document::text body from proposal_document_versions where proposal_id=${f.ids.P}`;
    expect(snapshot.body).not.toMatch(
      /technical_scope_apply|technical_scope_commercial_completion|sourceActorName|requestId|PURCHASE_PRIVATE_SECRET/,
    );
    expect(snapshot.body).toContain("20 dias úteis");
  });
});
it("technical revision SQL completes commercially in the first atomic application without losing the source", async () => {
  await f.subject(async (tx) => {
    const r = await ready(tx),
      scope = f.scope();
    scope.general.objective = "Comercial ajustou entregáveis";
    await tx`update proposals set variables=variables||${tx.json({ service_scope: scope, technical_scope_apply: { requestId: r.id, responseVersion: r.version }, technical_scope_commercial_completion: { reason: "Assumo a definição comercial deste escopo alterado." } })}::jsonb where id=${f.ids.P}`;
    expect(await review(tx)).toMatchObject({
      state: "commercial",
      requestId: r.id,
      actorName: "Comercial",
    });
  });
});
it("technical revision SQL rejects null missing short and non-string completion reasons atomically", async () => {
  for (const completion of [
    {},
    { reason: null },
    { reason: 42 },
    { reason: "   " },
    { reason: "curto" },
  ])
    await f.subject(async (tx) => {
      const r = await ready(tx),
        scope = f.scope();
      scope.general.objective = "Mudança técnica";
      await apply(tx, r, scope);
      await expect(
        tx.savepoint(async (sp) => {
          await sp`update proposals set variables=variables||${sp.json({ technical_scope_commercial_completion: completion })}::jsonb where id=${f.ids.P}`;
        }),
      ).rejects.toThrow();
      expect((await review(tx)).state).toBe("requires_review");
      await tx.unsafe("RESET ROLE");
      expect(
        (
          await tx`select count(*)::int n from proposal_technical_scope_changes where action='commercial_completed'`
        )[0].n,
      ).toBe(0);
    });
});
it("technical revision SQL prevents commercial completion without its action key", async () => {
  await expect(
    f.subject(async (tx) => {
      const r = await ready(tx);
      await apply(tx, r);
      await tx.unsafe("RESET ROLE");
      await tx`update job_role_permission_overrides set effect='deny'where role_id=${f.ids.R} and permission_key='techsales.technical_scope.update.own'`;
      await f.claims(tx, f.ids.U);
      await tx`update proposals set variables=variables||'{"technical_scope_commercial_completion":{"reason":"Não pode assumir sem permissão de ação."}}'where id=${f.ids.P}`;
    }),
  ).rejects.toMatchObject({ code: "42501" });
});
it("technical revision SQL never labels commercial self-completion as technical", async () => {
  await f.subject(async (tx) => {
    const r = await ready(tx, true);
    await apply(tx, r);
    expect(await review(tx)).toMatchObject({
      state: "commercial",
      authorKind: "commercial",
      sourceActorName: "Comercial",
    });
  });
});
it("technical revision SQL redacts request history from a proposal editor missing or denied technical view", async () => {
  for (const mode of ["missing", "deny"])
    await f.subject(async (tx) => {
      const r = await ready(tx);
      await apply(tx, r);
      await tx.unsafe("RESET ROLE");
      if (mode === "missing")
        await tx`delete from job_role_permission_overrides where role_id=${f.ids.R} and permission_key like 'techsales.technical_scope.%'`;
      else
        await tx`update job_role_permission_overrides set effect='deny'where role_id=${f.ids.R} and permission_key='techsales.technical_scope.view.own'`;
      await f.claims(tx, f.ids.U);
      await tx`update proposals set title='Ajuste comercial permitido',total_amount=4500 where id=${f.ids.P}`;
      const info = await review(tx);
      expect(info.requestId).toBeNull();
      expect(info.reviewedScope).toBeNull();
      expect(info.sourceActorName).toBeNull();
      expect(JSON.stringify(info)).not.toContain(r.id);
    });
});
it("technical revision SQL protects immutable sent bytes and provenance", async () => {
  await f.subject(async (tx) => {
    const r = await ready(tx);
    await apply(tx, r);
    await send(tx);
    await expect(
      tx.savepoint(async (sp) => {
        await apply(sp, r);
      }),
    ).rejects.toMatchObject({ code: "42501" });
    await expect(
      tx.savepoint(async (sp) => {
        await sp`update proposals set body='Outra versão'where id=${f.ids.P}`;
      }),
    ).rejects.toMatchObject({ code: "42501" });
    await tx.unsafe("RESET ROLE");
    const [p] =
      await tx`select version,variables->>'document_hash' hash from proposals where id=${f.ids.P}`;
    expect(p.hash).toMatch(/^[a-f0-9]{64}$/);
    expect(
      (
        await tx`select count(*)::int n from proposal_document_versions where proposal_id=${f.ids.P}`
      )[0].n,
    ).toBe(1);
  });
});
it("technical revision SQL creates a source-bound new request preserving the ready parent and idempotency", async () => {
  await f.subject(async (tx) => {
    const r = await ready(tx);
    await apply(tx, r);
    const payload = { ...f.payload(), proposalId: f.ids.P, parentRequestId: r.id };
    const op = randomUUID();
    const child = await f.create(tx, payload, op);
    expect(child.parentRequestId).toBe(r.id);
    expect((await f.create(tx, payload, op)).id).toBe(child.id);
    await tx.unsafe("RESET ROLE");
    const [parent] =
      await tx`select status,version,response_scope from deal_technical_scope_requests where id=${r.id}`;
    expect(parent).toMatchObject({
      status: "ready",
      version: r.version,
      response_scope: f.scope(),
    });
  });
});
it("technical revision SQL rejects unrelated or open revision parents and preserves private ACLs", async () => {
  await f.subject(async (tx) => {
    const r = await f.create(tx);
    await expect(
      tx.savepoint(async (sp) => {
        await f.create(sp, { ...f.payload(), parentRequestId: r.id, proposalId: f.ids.P });
      }),
    ).rejects.toMatchObject({ code: "42501" });
    await expect(
      tx.savepoint(async (sp) => {
        await sp`select proposal_technical_scope_source(${f.ids.P}::uuid)`;
      }),
    ).rejects.toMatchObject({ code: "42501" });
    await expect(
      tx.savepoint(async (sp) => {
        await sp`update proposal_technical_scope_authorship set state='technical'where proposal_id=${f.ids.P}`;
      }),
    ).rejects.toMatchObject({ code: "42501" });
  });
});
it("technical revision SQL rolls back private history when the atomic proposal write fails", async () => {
  await f.subject(async (tx) => {
    const r = await ready(tx);
    const id = randomUUID();
    await expect(
      tx.savepoint(async (sp) => {
        await sp`insert into proposals(id,workspace_id,owner_id,title,body,version,status,locked,deal_id,quote_id,variables)values(${id},${f.ids.W},${f.ids.U},'Teste','','1','draft',false,${f.ids.D},${f.ids.Q},${sp.json({ service_scope: f.scope(), technical_scope_apply: { requestId: r.id, responseVersion: r.version } })}::jsonb)`;
        await sp.unsafe("SET CONSTRAINTS ALL IMMEDIATE");
        throw Error("force the complete write to roll back");
      }),
    ).rejects.toThrow("force the complete write");
    await tx.unsafe("RESET ROLE");
    expect(
      (
        await tx`select count(*)::int n from proposal_technical_scope_changes where proposal_id=${id}`
      )[0].n,
    ).toBe(0);
    expect((await tx`select count(*)::int n from proposals where id=${id}`)[0].n).toBe(0);
  });
});
it("technical revision SQL does not capture ignored inserts over an existing proposal", async () => {
  await f.subject(async (tx) => {
    const r = await ready(tx);
    await apply(tx, r);
    await tx.unsafe("RESET ROLE");
    const [before] =
      await tx`select md5(to_jsonb(a)::text) h from proposal_technical_scope_authorship a where proposal_id=${f.ids.P}`;
    const [events] =
      await tx`select count(*)::int n from proposal_technical_scope_changes where proposal_id=${f.ids.P}`;
    await f.claims(tx, f.ids.U);
    await expect(
      tx.savepoint(async (sp) => {
        await sp`insert into proposals(id,workspace_id,owner_id,title,body,version,status,locked,variables)values(${f.ids.P},${f.ids.W},${f.ids.U},'Tentativa duplicada','',1,'draft',false,'{}')on conflict(id)do nothing`;
      }),
    ).rejects.toMatchObject({ code: "42501" });
    await tx.unsafe("RESET ROLE");
    expect(
      (
        await tx`select md5(to_jsonb(a)::text) h from proposal_technical_scope_authorship a where proposal_id=${f.ids.P}`
      )[0].h,
    ).toBe(before.h);
    expect(
      (
        await tx`select count(*)::int n from proposal_technical_scope_changes where proposal_id=${f.ids.P}`
      )[0].n,
    ).toBe(events.n);
  });
});
it("technical revision SQL keeps sealed authorship frozen after source edits and benign token rotation", async () => {
  await f.subject(async (tx) => {
    const r = await ready(tx);
    await apply(tx, r);
    await send(tx);
    const before = await review(tx);
    await tx.unsafe("RESET ROLE");
    await tx`update quote_line_items set quantity=190 where id=${f.ids.L1}`;
    // Capability rotation is an existing server-authorized operation, not a caller column grant.
    await tx`update proposals set public_token='server-rotated-capability',updated_at=now() where id=${f.ids.P}`;
    await f.claims(tx, f.ids.U);
    expect(await review(tx)).toEqual(before);
  });
});
it("technical revision SQL hides the private provenance column and immutable tables", async () => {
  await f.subject(async (tx) => {
    await expect(
      tx.savepoint(async (sp) => {
        await sp`select * from proposal_technical_scope_authorship where proposal_id=${f.ids.P}`;
      }),
    ).rejects.toMatchObject({ code: "42501" });
    await expect(
      tx.savepoint(async (sp) => {
        await sp`update proposal_technical_scope_authorship set state='technical'where proposal_id=${f.ids.P}`;
      }),
    ).rejects.toMatchObject({ code: "42501" });
    await tx.unsafe("RESET ROLE");
    const rights =
      await tx`select r.rolname,t,has_table_privilege(r.oid,t,'SELECT,INSERT,UPDATE,DELETE') any_access from pg_roles r cross join unnest(array['proposal_technical_scope_authorship','proposal_technical_scope_changes','proposal_technical_scope_pending'])t where r.rolname in('authenticated','anon','service_role','sandbox_exec')`;
    expect(rights).toHaveLength(12);
    expect(rights.every((x) => !x.any_access)).toBe(true);
    expect(
      (
        await tx`select rolname,rolsuper,rolbypassrls from pg_roles where rolname='technical_scope_migrator'`
      )[0],
    ).toMatchObject({ rolsuper: false, rolbypassrls: false });
  });
});
it("technical revision SQL cleans ignored uniqueness conflicts without authoring any proposal", async () => {
  await f.subject(async (tx) => {
    await tx.unsafe("RESET ROLE");
    await tx.unsafe("CREATE UNIQUE INDEX fixture_proposal_unique_title ON proposals(title)");
    await f.claims(tx, f.ids.U);
    const ignored = randomUUID();
    await tx`insert into proposals(id,workspace_id,owner_id,title,body,version,status,locked,variables)values(${ignored},${f.ids.W},${f.ids.U},'Proposta','',1,'draft',false,'{}')on conflict(title)do nothing`;
    await tx.unsafe("RESET ROLE");
    expect(
      (
        await tx`select count(*)::int n from proposal_technical_scope_authorship where proposal_id=${ignored}`
      )[0].n,
    ).toBe(0);
    expect(
      (
        await tx`select count(*)::int n from proposal_technical_scope_changes where proposal_id=${ignored}`
      )[0].n,
    ).toBe(0);
    expect(
      (
        await tx`select count(*)::int n from proposal_technical_scope_pending where proposal_id=${ignored}`
      )[0].n,
    ).toBe(1);
    await tx.unsafe("SET CONSTRAINTS ALL IMMEDIATE");
    expect(
      (
        await tx`select count(*)::int n from proposal_technical_scope_pending where proposal_id=${ignored}`
      )[0].n,
    ).toBe(0);
  });
});
it("technical revision SQL persists real authorship inside a savepoint and leaves no handoff", async () => {
  await f.subject(async (tx) => {
    const r = await ready(tx);
    await tx.savepoint(async (sp) => {
      await sp.unsafe("SET CONSTRAINTS ALL IMMEDIATE");
      await apply(sp, r);
      await sp.unsafe("SET CONSTRAINTS ALL IMMEDIATE");
    });
    expect(await review(tx)).toMatchObject({ state: "technical", requestId: r.id });
    await tx.unsafe("RESET ROLE");
    expect((await tx`select count(*)::int n from proposal_technical_scope_pending`)[0].n).toBe(0);
  });
});
async function prepareEmail(tx: Tx) {
  return (await tx`select proposal_technical_scope_prepare_email(${f.ids.P}::uuid) result`)[0]
    .result;
}
it("technical email prepare SQL permits an authorized sender and reuses a sealed version on retry", async () => {
  await f.subject(async (tx) => {
    const r = await ready(tx);
    await apply(tx, r);
    expect(await prepareEmail(tx)).toEqual({ ok: true, alreadySealed: false });
    await tx.unsafe("RESET ROLE");
    const [before] =
      await tx`select version,variables,public_token from proposals where id=${f.ids.P}`;
    await tx`update quote_line_items set quantity=190 where id=${f.ids.L1}`;
    await tx`delete from job_role_permission_overrides where role_id=${f.ids.R} and permission_key='techsales.proposals.update.own'`;
    await f.claims(tx, f.ids.U);
    expect(await prepareEmail(tx)).toEqual({ ok: true, alreadySealed: true });
    await tx.unsafe("RESET ROLE");
    expect(
      (await tx`select version,variables,public_token from proposals where id=${f.ids.P}`)[0],
    ).toEqual(before);
    expect(
      (
        await tx`select count(*)::int n from proposal_document_versions where proposal_id=${f.ids.P}`
      )[0].n,
    ).toBe(1);
  });
});
it("technical email prepare SQL rejects missing sender permission", async () => {
  await expect(
    f.subject(async (tx) => {
      const r = await ready(tx);
      await apply(tx, r);
      await tx.unsafe("RESET ROLE");
      await tx`delete from job_role_permission_overrides where role_id=${f.ids.R} and permission_key='techsales.proposal_send.manage.own'`;
      await f.claims(tx, f.ids.U);
      await prepareEmail(tx);
    }),
  ).rejects.toMatchObject({ code: "42501" });
});
it("technical email prepare SQL respects explicit deny for the sender", async () => {
  await expect(
    f.subject(async (tx) => {
      const r = await ready(tx);
      await apply(tx, r);
      await tx.unsafe("RESET ROLE");
      await tx`update job_role_permission_overrides set effect='deny'where role_id=${f.ids.R} and permission_key='techsales.proposal_send.manage.own'`;
      await f.claims(tx, f.ids.U);
      await prepareEmail(tx);
    }),
  ).rejects.toMatchObject({ code: "42501" });
});
it("technical email prepare SQL isolates another workspace with valid area permissions", async () => {
  await expect(
    f.subject(async (tx) => {
      const r = await ready(tx);
      await apply(tx, r);
      await tx.unsafe("RESET ROLE");
      await tx`update profiles set active_workspace_id=${f.ids.B} where id=${f.ids.U}`;
      for (const action of ["view", "manage"])
        await tx`insert into job_role_permission_overrides(workspace_id,role_id,permission_key,effect)values(${f.ids.B},${f.ids.RB},${"techsales.proposal_send." + action + ".own"},'grant')`;
      await f.claims(tx, f.ids.U);
      await prepareEmail(tx);
    }),
  ).rejects.toMatchObject({ code: "42501" });
});
it("technical email prepare SQL rejects inactive sender membership", async () => {
  await expect(
    f.subject(async (tx) => {
      const r = await ready(tx);
      await apply(tx, r);
      await tx.unsafe("RESET ROLE");
      await tx`update workspace_members set status='inactive'where user_id=${f.ids.U}`;
      await f.claims(tx, f.ids.U);
      await prepareEmail(tx);
    }),
  ).rejects.toMatchObject({ code: "42501" });
});
it("technical email prepare SQL rejects readonly and pending technical changes before sealing", async () => {
  await f.subject(async (tx) => {
    const r = await ready(tx),
      scope = f.scope();
    scope.general.objective = "Nova funcionalidade ainda sem revisão";
    await apply(tx, r, scope);
    await expect(tx.savepoint(prepareEmail)).rejects.toMatchObject({ code: "42501" });
    await f.claims(tx, f.ids.U, true);
    await expect(tx.savepoint(prepareEmail)).rejects.toMatchObject({ code: "42501" });
    await tx.unsafe("RESET ROLE");
    const [p] = await tx`select status,locked from proposals where id=${f.ids.P}`;
    expect(p).toEqual({ status: "draft", locked: false });
    expect(
      (
        await tx`select count(*)::int n from proposal_document_versions where proposal_id=${f.ids.P}`
      )[0].n,
    ).toBe(0);
  });
});
it("technical email prepare SQL freezes current source rows and FK inserts until commit", async () => {
  const other = anotherFixtureConnection();
  try {
    await f.subject(async (tx) => {
      const r = await ready(tx);
      await apply(tx, r);
      await prepareEmail(tx);
      await expect(
        other.begin(async (writer) => {
          await writer.unsafe("SET LOCAL lock_timeout='100ms'");
          await writer`update quote_line_items set quantity=171 where id=${f.ids.L1}`;
        }),
      ).rejects.toMatchObject({ code: "55P03" });
      await expect(
        other.begin(async (writer) => {
          await writer.unsafe("SET LOCAL lock_timeout='100ms'");
          await writer`insert into quote_line_items(id,workspace_id,quote_id,name,quantity)values(${randomUUID()},${f.ids.W},${f.ids.Q},'Novo item',1)`;
        }),
      ).rejects.toMatchObject({ code: "55P03" });
    });
  } finally {
    await other.end();
  }
});
it("technical revision SQL discards an ignored insert racing a foreign privileged creator", async () => {
  const other = anotherFixtureConnection(),
    id = randomUUID();
  let release!: () => void, inserted!: () => void;
  const seen = new Promise<void>((resolve) => {
      inserted = resolve;
    }),
    barrier = new Promise<void>((resolve) => {
      release = resolve;
    });
  const creator = other.begin(async (writer) => {
    await writer`insert into proposals(id,workspace_id,owner_id,title,body,version,status,locked,variables)values(${id},${f.ids.B},${f.ids.P},'Foreign race source','FOREIGN_PRIVATE',1,'draft',false,'{}')`;
    inserted();
    await barrier;
  });
  try {
    await seen;
    await f.subject(async (tx) => {
      const timer = setTimeout(release, 100);
      try {
        await tx`insert into proposals(id,workspace_id,owner_id,title,body,version,status,locked,variables)values(${id},${f.ids.W},${f.ids.U},'Ignored local proposal','',1,'draft',false,'{}')on conflict(id)do nothing`;
      } finally {
        clearTimeout(timer);
      }
      await tx.unsafe("RESET ROLE");
      expect(
        (
          await tx`select count(*)::int n from proposal_technical_scope_authorship where proposal_id=${id}`
        )[0].n,
      ).toBe(0);
      expect(
        (
          await tx`select count(*)::int n from proposal_technical_scope_changes where proposal_id=${id}`
        )[0].n,
      ).toBe(0);
      await tx.unsafe("SET CONSTRAINTS ALL IMMEDIATE");
      expect(
        (
          await tx`select count(*)::int n from proposal_technical_scope_pending where proposal_id=${id}`
        )[0].n,
      ).toBe(0);
      expect((await tx`select workspace_id,body from proposals where id=${id}`)[0]).toEqual({
        workspace_id: f.ids.B,
        body: "FOREIGN_PRIVATE",
      });
    });
  } finally {
    release();
    await creator;
    await f.db`delete from proposals where id=${id}`;
    await other.end();
  }
});
it("technical revision SQL revokes inherited sandbox defaults only on the new private ledgers", async () => {
  const defaults =
    await f.db`select x.privilege_type from pg_default_acl d cross join lateral aclexplode(d.defaclacl) x join pg_roles r on r.oid=x.grantee where d.defaclrole='technical_scope_migrator'::regrole and d.defaclnamespace='public'::regnamespace and d.defaclobjtype='r' and r.rolname='sandbox_exec' order by x.privilege_type`;
  expect(defaults.map((x) => x.privilege_type)).toEqual(["INSERT", "SELECT"]);
  await f.db.begin(async (tx) => {
    await tx.unsafe("SET LOCAL ROLE sandbox_exec");
    for (const table of [
      "proposal_technical_scope_authorship",
      "proposal_technical_scope_changes",
      "proposal_technical_scope_pending",
    ]) {
      await expect(
        tx.savepoint(async (sp) => {
          await sp.unsafe("SELECT 1 FROM public." + table + " LIMIT 1");
        }),
      ).rejects.toMatchObject({ code: "42501" });
      await expect(
        tx.savepoint(async (sp) => {
          await sp.unsafe("INSERT INTO public." + table + " DEFAULT VALUES");
        }),
      ).rejects.toMatchObject({ code: "42501" });
    }
  });
});
it("technical revision SQL removes inherited anonymous and service function grants and exposes only two authenticated entrypoints", async () => {
  const acls =
    await f.db`select p.proname,coalesce(r.rolname,'PUBLIC') role_name,x.privilege_type from pg_proc p join pg_namespace n on n.oid=p.pronamespace cross join lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner)))x left join pg_roles r on r.oid=x.grantee where n.nspname='public' and p.proname like 'proposal_technical_scope_%'`;
  expect(
    acls.some((x) => ["PUBLIC", "anon", "service_role", "sandbox_exec"].includes(x.role_name)),
  ).toBe(false);
  expect(
    acls
      .filter((x) => x.role_name === "authenticated")
      .map((x) => x.proname)
      .sort(),
  ).toEqual(["proposal_technical_scope_prepare_email", "proposal_technical_scope_review"]);
  expect(
    acls
      .filter((x) => x.role_name !== "authenticated")
      .every((x) =>
        ["technical_scope_migrator", "techerp_technical_scope_reader"].includes(x.role_name),
      ),
  ).toBe(true);
  const source = acls
    .filter((x) => x.proname === "proposal_technical_scope_source")
    .map((x) => x.role_name)
    .sort();
  expect(source).toEqual(["technical_scope_migrator", "techerp_technical_scope_reader"].sort());
});
