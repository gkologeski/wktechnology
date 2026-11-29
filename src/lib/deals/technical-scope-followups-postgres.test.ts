import { afterAll, beforeAll, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import {
  createTechnicalScopeFixture,
  type TechnicalScopeFixture,
} from "../../../tests/fixtures/technical-scope-notifications";

let f: TechnicalScopeFixture;
beforeAll(async () => {
  f = await createTechnicalScopeFixture();
}, 120000);
afterAll(async () => {
  if (f) await f.close();
}, 30000);

it("technical followups SQL permits authorized source-bound task", async () => {
  await f.subject(async (tx) => {
    const request = await f.create(tx);
    expect(request.task.status).toBe("pending");
    expect(request.task.href).toBeNull();
    expect(request.task.executeHref).toContain(
      `/deals/${f.ids.D}/technical-scope?request=${request.id}`,
    );
    await f.claims(tx, f.ids.O);
    const ready = await f.manage(tx, request.id, 1, "respond_technical", {
      message: "Escopo técnico concluído com critérios verificáveis.",
      responseScope: f.scope(),
    });
    expect(ready.task.id).toBe(request.task.id);
    expect(ready.task.status).toBe("done");
    await tx.unsafe("RESET ROLE");
    const [row] = await tx`select * from activities where id=${request.task.id}`;
    expect(row.related_deal_id).toBeNull();
    expect(row.completed).toBe(true);
    expect(row.subject).toBe("Preparar escopo técnico");
    expect(row.recurrence).toBeNull();
    const [counts] =
      await tx`select (select count(*)::int from deal_technical_scope_tasks) tasks,(select count(*)::int from activities) activities`;
    expect(counts).toEqual({ tasks: 1, activities: 1 });
  });
});
it("technical followups SQL rejects missing permission", async () => {
  await expect(
    f.subject(
      async (tx) => {
        await f.create(tx);
      },
      { missing: true },
    ),
  ).rejects.toMatchObject({ code: "42501" });
});
it("technical followups SQL respects explicit deny", async () => {
  await expect(
    f.subject(
      async (tx) => {
        await f.create(tx);
      },
      { deny: true },
    ),
  ).rejects.toMatchObject({ code: "42501" });
});
it("technical followups SQL isolates another workspace", async () => {
  await expect(
    f.subject(
      async (tx) => {
        await f.create(tx);
      },
      { workspace: f.ids.B },
    ),
  ).rejects.toMatchObject({ code: "42501" });
});
it("technical followups SQL rejects inactive member", async () => {
  await expect(
    f.subject(
      async (tx) => {
        await f.create(tx);
      },
      { inactive: true },
    ),
  ).rejects.toMatchObject({ code: "42501" });
});
it("technical followups SQL rejects readonly requests and private helper access", async () => {
  await expect(
    f.subject(
      async (tx) => {
        await f.create(tx);
      },
      { readOnly: true },
    ),
  ).rejects.toMatchObject({ code: "42501" });
  await expect(
    f.subject(async (tx) => {
      await tx`select deal_technical_scope_due_tick(100)`;
    }),
  ).rejects.toMatchObject({ code: "42501" });
  await expect(
    f.subject(async (tx) => {
      await tx`select deal_technical_scope_task_sync(${randomUUID()}::uuid)`;
    }),
  ).rejects.toMatchObject({ code: "42501" });
});

async function worker(tx: Parameters<TechnicalScopeFixture["claims"]>[0], limit = 100) {
  await tx.unsafe("RESET ROLE");
  await tx`select set_config('request.jwt.claims',${JSON.stringify({ role: "service_role" })},true)`;
  await tx.unsafe("SET LOCAL ROLE service_role");
  const [row] = await tx`select deal_technical_scope_due_tick(${limit}) result`;
  return row.result;
}
async function placeDeadlines(
  tx: Parameters<TechnicalScopeFixture["claims"]>[0],
  id: string,
  both = true,
) {
  // Move only this disposable fixture's clock placement; production callers cannot write source rows.
  await tx.unsafe("RESET ROLE");
  await tx`update deal_technical_scope_requests set first_response_due_at=now()-interval '2 days',delivery_due_at=case when ${both} then now()-interval '1 day' else now()+interval '1 day' end where id=${id}`;
}
it("technical followups SQL has no historical backfill and private ledger ACLs", async () => {
  const [row] =
    await f.db`select (select count(*)::int from deal_technical_scope_tasks) tasks,(select count(*)::int from deal_technical_scope_occurrences) occurrences,(select count(*)::int from deal_technical_scope_delegations) delegations`;
  expect(row).toEqual({ tasks: 0, occurrences: 0, delegations: 0 });
  const acl =
    await f.db`select r.rolname,t,has_table_privilege(r.oid,t,'INSERT,UPDATE,DELETE') writable from pg_roles r cross join unnest(array['deal_technical_scope_tasks','deal_technical_scope_occurrences','deal_technical_scope_delegations'])t where r.rolname in('authenticated','anon','service_role')`;
  expect(acl).toHaveLength(9);
  expect(acl.every((x) => x.writable === false)).toBe(true);
});
it("technical followups SQL prevents manual task closure reassignment and removal", async () => {
  for (const action of ["complete", "reassign", "delete", "metadata"]) {
    await expect(
      f.subject(async (tx) => {
        const r = await f.create(tx);
        await tx.unsafe("RESET ROLE");
        if (action === "complete")
          await tx`update activities set completed=true,task_status='completed' where id=${r.task.id}`;
        if (action === "reassign")
          await tx`update activities set assigned_to=${f.ids.P} where id=${r.task.id}`;
        if (action === "delete") await tx`delete from activities where id=${r.task.id}`;
        if (action === "metadata")
          await tx`update activities set custom_fields='{"private_price":4500}' where id=${r.task.id}`;
      }),
    ).rejects.toMatchObject({ code: "42501" });
  }
});
it("technical followups SQL keeps ordinary activity triggers and assignments intact", async () => {
  await f.subject(async (tx) => {
    const request = await f.create(tx);
    await tx.unsafe("RESET ROLE");
    const [triggers] =
      await tx`select count(*)::int n from pg_trigger where tgrelid='activities'::regclass and not tgisinternal`;
    expect(triggers.n).toBe(13); // all 12 production triggers + the source-bound guard
    const id = randomUUID();
    await tx`insert into activities(id,workspace_id,owner_id,assigned_to,type,subject,due_date,recurrence)values(${id},${f.ids.W},${f.ids.U},${f.ids.U},'task','Tarefa recorrente',now(),'{}')`;
    await tx`update activities set completed=true where id=${id}`;
    const children = await tx`select id from activities where recurrence_parent_id=${id}`;
    expect(children).toHaveLength(1);
    await tx`delete from activities where id=${children[0].id}`;
    const signal =
      await tx`select * from workspace_realtime_signals where workspace_id=${f.ids.W} and table_name='activities'`;
    expect(signal).toHaveLength(1);
    const [managed] =
      await tx`select count(*)::int n from activities where recurrence_parent_id=${request.task.id}`;
    expect(managed.n).toBe(0);
    await f.claims(tx, f.ids.U);
    await expect(
      tx.savepoint(async (sp) => {
        await sp`insert into activities(workspace_id,owner_id,assigned_to,type,subject)values(${f.ids.W},${f.ids.O},${f.ids.O},'task','Sem atribuição autorizada')`;
      }),
    ).rejects.toMatchObject({ code: "42501" });
  });
});
it("technical followups SQL constrains task visibility without broad task grants", async () => {
  await f.subject(async (tx) => {
    const request = await f.create(tx);
    await f.claims(tx, f.ids.O);
    expect(await tx`select id from activities where id=${request.task.id}`).toHaveLength(0);
    await tx.unsafe("RESET ROLE");
    // Existing generic task grants must not bypass the technical source's own permission.
    await tx`insert into job_role_permission_overrides(workspace_id,role_id,permission_key,effect)values(${f.ids.W},${f.ids.L3},'techsales.tasks.view.workspace','grant')`;
    await f.claims(tx, f.ids.P);
    expect(await tx`select id from activities where id=${request.task.id}`).toHaveLength(0);
    const [queue] = await tx`select deal_technical_scope_queue(0) result`;
    expect(queue.result.items).toHaveLength(0);
  });
});
it("technical followups SQL emits idempotent deadline proofs without reading completion", async () => {
  await f.subject(async (tx) => {
    const request = await f.create(tx);
    await placeDeadlines(tx, request.id);
    const first = await worker(tx);
    expect(first.enqueued).toBe(2);
    const second = await worker(tx);
    expect(second.enqueued).toBe(0);
    await tx.unsafe("RESET ROLE");
    const rows =
      await tx`select * from deal_technical_scope_occurrences where deadline_kind is not null order by deadline_kind`;
    expect(rows).toHaveLength(2);
    expect(
      rows.every(
        (x) =>
          x.actor_id === null && x.domain_event_id === null && x.recipient_purpose === "primary",
      ),
    ).toBe(true);
    expect(JSON.stringify(rows)).not.toMatch(
      /SALE_FINANCIAL_SECRET|PURCHASE_MARGIN_SECRET|987654|funcionalidades|Preparar escopo do aplicativo/,
    );
    await f.claims(tx, f.ids.O);
    await tx`select deal_technical_scope_context(${f.ids.D}::uuid,${f.ids.Q}::uuid,null,${request.id}::uuid,0)`;
    const [queue] = await tx`select deal_technical_scope_queue(0) result`;
    expect(queue.result.items[0].firstRespondedAt).toBeNull();
    expect(queue.result.items[0].urgent).toBe(true);
    await tx.unsafe("RESET ROLE");
    const [source] =
      await tx`select first_responded_at,completed from deal_technical_scope_requests r join deal_technical_scope_tasks t on t.request_id=r.id join activities a on a.id=t.activity_id where r.id=${request.id}`;
    expect(source.first_responded_at).toBeNull();
    expect(source.completed).toBe(false);
  });
});
it("technical followups SQL preserves delivery proof through explicit first response and invalidates reschedule", async () => {
  await f.subject(async (tx) => {
    const r = await f.create(tx);
    await placeDeadlines(tx, r.id);
    await worker(tx);
    await tx.unsafe("RESET ROLE");
    const occurrences =
      await tx`select id,deadline_kind from deal_technical_scope_occurrences where deadline_kind is not null`;
    await f.claims(tx, f.ids.O);
    await f.manage(tx, r.id, 1, "start", {
      message: "Iniciando a análise técnica da solicitação.",
    });
    await tx.unsafe("RESET ROLE");
    for (const o of occurrences) {
      const [proof] = await tx`select deal_technical_scope_occurrence_current(${o.id}) current`;
      expect(proof.current).toBe(o.deadline_kind === "delivery");
    }
    await f.claims(tx, f.ids.U);
    const next = await f.manage(tx, r.id, 2, "reschedule", {
      message: "Novo prazo acordado para a análise técnica.",
      firstResponseDueAt: "2036-01-03T12:00:00Z",
      deliveryDueAt: "2036-01-04T12:00:00Z",
    });
    expect(next.task.id).toBe(r.task.id);
    await tx.unsafe("RESET ROLE");
    for (const o of occurrences)
      expect(
        (await tx`select deal_technical_scope_occurrence_current(${o.id}) current`)[0].current,
      ).toBe(false);
  });
});
it("technical followups SQL delegates only eligible current backup and records real responder", async () => {
  await f.subject(async (tx) => {
    const r = await f.create(tx);
    await tx.unsafe("RESET ROLE");
    await tx`update deal_technical_scope_settings set substitute_id=${f.ids.P} where workspace_id=${f.ids.W}`;
    await placeDeadlines(tx, r.id);
    expect((await worker(tx)).delegated).toBe(2);
    await f.claims(tx, f.ids.P);
    const [context] =
      await tx`select deal_technical_scope_context(${f.ids.D}::uuid,${f.ids.Q}::uuid,null,${r.id}::uuid,0) result`;
    expect(context.result.requests[0].substitution.state).toBe("delegated");
    const started = await f.manage(tx, r.id, 1, "start", {
      message: "Substituto iniciou a análise técnica solicitada.",
    });
    expect(started.assigneeId).toBe(f.ids.O);
    const ready = await f.manage(tx, r.id, 2, "respond_technical", {
      message: "Escopo concluído pelo substituto com critérios técnicos verificáveis.",
      responseScope: f.scope(),
    });
    expect(ready.respondedBy).toBe(f.ids.P);
    expect(ready.assigneeId).toBe(f.ids.O);
    expect(ready.history.at(-1).actorId).toBe(f.ids.P);
    expect(ready.task.status).toBe("done");
    await tx.unsafe("RESET ROLE");
    expect(
      (await tx`select deal_technical_scope_notification_substitute(${r.id}) substitute`)[0]
        .substitute,
    ).toBeNull();
  });
});
it("technical followups SQL supports late backup activation without alerting primary twice", async () => {
  await f.subject(async (tx) => {
    const r = await f.create(tx);
    await tx.unsafe("RESET ROLE");
    await tx`update deal_technical_scope_settings set substitute_id=${f.ids.P} where workspace_id=${f.ids.W}`;
    await tx`update workspace_members set status='inactive' where workspace_id=${f.ids.W} and user_id=${f.ids.P}`;
    await placeDeadlines(tx, r.id);
    expect((await worker(tx)).enqueued).toBe(2);
    await f.claims(tx, f.ids.O);
    const [context] =
      await tx`select deal_technical_scope_context(${f.ids.D}::uuid,${f.ids.Q}::uuid,null,${r.id}::uuid,0) result`;
    expect(context.result.requests[0].substitution.state).toBe("unavailable");
    await tx.unsafe("RESET ROLE");
    await tx`update workspace_members set status='active' where workspace_id=${f.ids.W} and user_id=${f.ids.P}`;
    expect((await worker(tx)).enqueued).toBe(2);
    expect((await worker(tx)).enqueued).toBe(0);
    await tx.unsafe("RESET ROLE");
    const occurrences =
      await tx`select id,recipient_purpose,target_user_id from deal_technical_scope_occurrences where deadline_kind is not null`;
    expect(occurrences.filter((o) => o.recipient_purpose === "primary")).toHaveLength(2);
    expect(occurrences.filter((o) => o.recipient_purpose === "substitute")).toHaveLength(2);
    for (const o of occurrences.filter((o) => o.recipient_purpose === "substitute")) {
      expect(
        (await tx`select deal_technical_scope_occurrence_target(${o.id},${f.ids.O}) allowed`)[0]
          .allowed,
      ).toBe(false);
      expect(
        (await tx`select deal_technical_scope_occurrence_target(${o.id},${f.ids.P}) allowed`)[0]
          .allowed,
      ).toBe(true);
    }
    await tx`update deal_technical_scope_settings set substitute_id=null where workspace_id=${f.ids.W}`;
    for (const o of occurrences.filter((o) => o.recipient_purpose === "substitute"))
      expect(
        (await tx`select deal_technical_scope_occurrence_current(${o.id}) current`)[0].current,
      ).toBe(false);
  });
});
it("technical followups SQL revokes backup access on deny inactive and workspace changes", async () => {
  for (const invalid of ["deny", "inactive", "workspace"]) {
    await f.subject(async (tx) => {
      const r = await f.create(tx);
      await tx.unsafe("RESET ROLE");
      await tx`update deal_technical_scope_settings set substitute_id=${f.ids.P} where workspace_id=${f.ids.W}`;
      await placeDeadlines(tx, r.id);
      await worker(tx);
      await tx.unsafe("RESET ROLE");
      if (invalid === "deny")
        await tx`update job_role_permission_overrides set effect='deny' where role_id=${f.ids.L3} and permission_key='techsales.technical_scope_reply.update.own'`;
      if (invalid === "inactive")
        await tx`update workspace_members set status='inactive' where workspace_id=${f.ids.W} and user_id=${f.ids.P}`;
      if (invalid === "workspace")
        await tx`update profiles set active_workspace_id=${f.ids.B} where id=${f.ids.P}`;
      await f.claims(tx, f.ids.P);
      await expect(
        tx.savepoint(async (sp) => {
          await sp`select deal_technical_scope_context(${f.ids.D}::uuid,${f.ids.Q}::uuid,null,${r.id}::uuid,0)`;
        }),
      ).rejects.toMatchObject({ code: "42501" });
    });
  }
});
it("technical followups SQL bounds each worker batch and advances past already processed requests", async () => {
  await f.subject(async (tx) => {
    const first = await f.create(tx);
    await tx.unsafe("RESET ROLE");
    const quote = randomUUID(),
      item = randomUUID();
    await tx`insert into quotes(id,workspace_id,deal_id,owner_id)values(${quote},${f.ids.W},${f.ids.D},${f.ids.U})`;
    await tx`insert into quote_line_items(id,workspace_id,quote_id,name,position,service_catalog_id,quantity,unit)values(${item},${f.ids.W},${quote},'Outro escopo',1,${f.ids.CAT},12,'h')`;
    const initialScope = f.scope();
    initialScope.services[0].id = item;
    initialScope.services[0].name = "Outro escopo";
    await f.claims(tx, f.ids.U);
    const second = await f.create(tx, { ...f.payload(), quoteId: quote, initialScope });
    await placeDeadlines(tx, first.id);
    await placeDeadlines(tx, second.id);
    expect((await worker(tx, 1)).enqueued).toBe(2);
    expect((await worker(tx, 1)).enqueued).toBe(2);
    expect((await worker(tx, 1)).enqueued).toBe(0);
    await tx.unsafe("RESET ROLE");
    expect(
      (
        await tx`select count(distinct request_id)::int n from deal_technical_scope_occurrences where deadline_kind is not null`
      )[0].n,
    ).toBe(2);
    await expect(
      tx.savepoint(async (sp) => {
        await worker(sp, 101);
      }),
    ).rejects.toMatchObject({ code: "P0001" });
  });
});
it("technical followups SQL keeps request retries idempotent and cancellation closes only managed task", async () => {
  await f.subject(async (tx) => {
    const operation = randomUUID();
    const first = await f.create(tx, f.payload(), operation),
      again = await f.create(tx, f.payload(), operation);
    expect(again.id).toBe(first.id);
    expect(again.task.id).toBe(first.task.id);
    const cancelled = await f.manage(tx, first.id, 1, "cancel", {
      message: "Solicitação cancelada pelo responsável comercial.",
    });
    expect(cancelled.task.status).toBe("cancelled");
    await tx.unsafe("RESET ROLE");
    const [counts] =
      await tx`select (select count(*)::int from activities) tasks,(select count(*)::int from deal_technical_scope_occurrences) occurrences`;
    expect(counts).toEqual({ tasks: 1, occurrences: 2 });
    expect(
      (
        await tx`select count(*)::int n from prospecting_sequence_runs where task_completed_at is not null`
      )[0].n,
    ).toBe(0);
    expect(
      (
        await tx`select count(*)::int n from activities where recurrence_parent_id=${first.task.id}`
      )[0].n,
    ).toBe(0);
  });
});
it("technical followups SQL orders active overdue and urgent queue consistently", async () => {
  await f.subject(async (tx) => {
    const closed = await f.create(tx);
    await f.manage(tx, closed.id, 1, "cancel", {
      message: "Encerrada a primeira solicitação apenas para histórico.",
    });
    const active = await f.create(tx, { ...f.payload(), urgent: false });
    await tx.unsafe("RESET ROLE");
    await tx`update deal_technical_scope_requests set delivery_due_at='2035-01-02',first_response_due_at='2035-01-01' where id=${closed.id}`;
    await f.claims(tx, f.ids.O);
    const [result] = await tx`select deal_technical_scope_queue(0) result`;
    expect(result.result.items.map((x: { id: string }) => x.id)).toEqual([active.id, closed.id]);
    expect(result.result.items[0].urgent).toBe(false);
    expect(result.result.items[0].firstRespondedAt).toBeNull();
    expect(result.result.items[0].task.executeHref).toContain("/technical-scope?request=");
  });
});
it("technical followups SQL retries only the exact completed backup operation with current authority", async () => {
  for (const invalid of ["none", "payload", "operation", "actor", "inactive", "deny", "readonly"]) {
    await f.subject(async (tx) => {
      const r = await f.create(tx);
      await tx.unsafe("RESET ROLE");
      await tx`update deal_technical_scope_settings set substitute_id=${f.ids.P} where workspace_id=${f.ids.W}`;
      await placeDeadlines(tx, r.id);
      await worker(tx);
      await f.claims(tx, f.ids.P);
      const operation = randomUUID(),
        data = {
          message: "Escopo concluído pelo substituto com critérios técnicos verificáveis.",
          responseScope: f.scope(),
        };
      const ready = await f.manage(tx, r.id, 1, "respond_technical", data, operation);
      expect(ready.task.status).toBe("done");
      if (invalid === "inactive" || invalid === "deny") {
        await tx.unsafe("RESET ROLE");
        if (invalid === "inactive")
          await tx`update workspace_members set status='inactive' where workspace_id=${f.ids.W} and user_id=${f.ids.P}`;
        else
          await tx`update job_role_permission_overrides set effect='deny' where role_id=${f.ids.L3} and permission_key='techsales.technical_scope_reply.update.own'`;
      }
      await f.claims(tx, invalid === "actor" ? f.ids.U : f.ids.P, invalid === "readonly");
      if (invalid === "none") {
        const retry = await f.manage(tx, r.id, 1, "respond_technical", data, operation);
        expect(retry).toEqual(ready);
        await expect(
          tx.savepoint(async (sp) => {
            await sp`select deal_technical_scope_context(${f.ids.D}::uuid,${f.ids.Q}::uuid,null,${r.id}::uuid,0)`;
          }),
        ).rejects.toMatchObject({ code: "42501" });
        await tx.unsafe("RESET ROLE");
        expect((await tx`select count(*)::int n from deal_technical_scope_events`)[0].n).toBe(2);
        expect((await tx`select count(*)::int n from deal_technical_scope_tasks`)[0].n).toBe(1);
      } else {
        await expect(
          tx.savepoint(async (sp) => {
            await f.manage(
              sp,
              r.id,
              1,
              "respond_technical",
              invalid === "payload"
                ? { ...data, message: "Mensagem alterada após a conclusão técnica anterior." }
                : data,
              invalid === "operation" ? randomUUID() : operation,
            );
          }),
        ).rejects.toMatchObject({ code: "42501" });
      }
    });
  }
});
it("technical followups SQL creates a fresh deadline generation after rescheduling away and back", async () => {
  await f.subject(async (tx) => {
    const r = await f.create(tx);
    await placeDeadlines(tx, r.id);
    await worker(tx);
    await tx.unsafe("RESET ROLE");
    const [original] =
      await tx`select first_response_due_at first,delivery_due_at delivery from deal_technical_scope_requests where id=${r.id}`;
    await f.claims(tx, f.ids.U);
    await f.manage(tx, r.id, 1, "reschedule", {
      message: "Reagendamento confirmado com a área responsável.",
      firstResponseDueAt: "2037-01-01T12:00:00Z",
      deliveryDueAt: "2037-01-02T12:00:00Z",
    });
    await f.manage(tx, r.id, 2, "reschedule", {
      message: "Retorno ao prazo técnico novamente confirmado.",
      firstResponseDueAt: "2036-01-01T12:00:00Z",
      deliveryDueAt: "2036-01-02T12:00:00Z",
    });
    // Simulate reaching the restored deadline using the same disposable clock placement.
    await tx.unsafe("RESET ROLE");
    await tx`update deal_technical_scope_requests set first_response_due_at=${original.first},delivery_due_at=${original.delivery} where id=${r.id}`;
    expect((await worker(tx)).enqueued).toBe(2);
    await tx.unsafe("RESET ROLE");
    const rows =
      await tx`select id,deadline_generation from deal_technical_scope_occurrences where deadline_kind is not null order by deadline_generation`;
    expect(rows.map((o) => o.deadline_generation)).toEqual([1, 1, 3, 3]);
    for (const o of rows)
      expect(
        (await tx`select deal_technical_scope_occurrence_current(${o.id}) current`)[0].current,
      ).toBe(o.deadline_generation === 3);
  });
});
it("technical followups SQL uses private set policy without exposing blocked identifiers", async () => {
  await f.subject(async (tx) => {
    const request = await f.create(tx);
    await tx.unsafe("RESET ROLE");
    for (const role of [f.ids.R, f.ids.Q, f.ids.L3])
      await tx`insert into job_role_permission_overrides(workspace_id,role_id,permission_key,effect)values(${f.ids.W},${role},'techsales.tasks.view.workspace','grant')`;
    const ordinary = randomUUID();
    await tx`insert into activities(id,workspace_id,owner_id,assigned_to,type,subject)values(${ordinary},${f.ids.W},${f.ids.U},${f.ids.U},'task','Atividade comum preservada')`;
    const [policy] =
      await tx`select pg_get_expr(polqual,polrelid) expression from pg_policy where polname='technical_scope_managed_task_select'and polrelid='activities'::regclass`;
    for (const actor of [f.ids.U, f.ids.O, f.ids.P]) {
      await f.claims(tx, actor);
      const actual = await tx`select id from activities order by id`;
      expect(actual.map((x) => x.id)).toEqual(
        (actor === f.ids.P ? [ordinary] : [ordinary, request.task.id]).sort(),
      );
      await expect(
        tx.savepoint(async (sp) => {
          await sp`select * from techerp_technical_policy.blocked_tasks()`;
        }),
      ).rejects.toMatchObject({ code: "42501" });
      await expect(
        tx.savepoint(async (sp) => {
          await sp.unsafe("SET LOCAL search_path=techerp_technical_policy,public");
          await sp.unsafe("SELECT * FROM blocked_tasks()");
        }),
      ).rejects.toMatchObject({ code: "42883" });
      await tx.unsafe("RESET ROLE");
      await tx.unsafe(
        "ALTER POLICY technical_scope_managed_task_select ON activities USING(public.deal_technical_scope_task_visible(workspace_id,id))",
      );
      await f.claims(tx, actor);
      const legacy = await tx`select id from activities order by id`;
      expect(actual).toEqual(legacy);
      await tx.unsafe("RESET ROLE");
      await tx.unsafe(
        "ALTER POLICY technical_scope_managed_task_select ON activities USING(" +
          policy.expression +
          ")",
      );
    }
    const [acl] =
      await tx`select has_schema_privilege('authenticated','techerp_technical_policy','USAGE') authenticated,has_schema_privilege('anon','techerp_technical_policy','USAGE') anon,has_schema_privilege('service_role','techerp_technical_policy','USAGE') service,has_function_privilege('authenticated','techerp_technical_policy.blocked_tasks()','EXECUTE') policy_execute`;
    expect(acl).toEqual({
      authenticated: false,
      anon: false,
      service: false,
      policy_execute: true,
    });
    for (const role of ["anon", "service_role"]) {
      await tx`select set_config('request.jwt.claims',${JSON.stringify({ role })},true)`;
      await tx.unsafe("SET LOCAL ROLE " + role);
      await expect(
        tx.savepoint(async (sp) => {
          await sp`select * from techerp_technical_policy.blocked_tasks()`;
        }),
      ).rejects.toMatchObject({ code: "42501" });
      await tx.unsafe("RESET ROLE");
    }
  });
});
it("technical followups SQL private set policy preserves deny inactive and foreign workspace results", async () => {
  for (const invalid of ["deny", "inactive", "workspace"]) {
    await f.subject(async (tx) => {
      const request = await f.create(tx);
      await tx.unsafe("RESET ROLE");
      await tx`insert into job_role_permission_overrides(workspace_id,role_id,permission_key,effect)values(${f.ids.W},${f.ids.Q},'techsales.tasks.view.workspace','grant')`;
      if (invalid === "deny")
        await tx`update job_role_permission_overrides set effect='deny'where role_id=${f.ids.Q} and permission_key='techsales.technical_scope_reply.view.own'`;
      if (invalid === "inactive")
        await tx`update workspace_members set status='inactive'where workspace_id=${f.ids.W} and user_id=${f.ids.O}`;
      if (invalid === "workspace")
        await tx`update profiles set active_workspace_id=${f.ids.B} where id=${f.ids.O}`;
      const [policy] =
        await tx`select pg_get_expr(polqual,polrelid) expression from pg_policy where polname='technical_scope_managed_task_select'and polrelid='activities'::regclass`;
      await f.claims(tx, f.ids.O);
      const current = await tx`select id from activities where id=${request.task.id}`;
      expect(current).toHaveLength(0);
      await tx.unsafe("RESET ROLE");
      await tx.unsafe(
        "ALTER POLICY technical_scope_managed_task_select ON activities USING(public.deal_technical_scope_task_visible(workspace_id,id))",
      );
      await f.claims(tx, f.ids.O);
      expect(await tx`select id from activities where id=${request.task.id}`).toEqual(current);
      await tx.unsafe("RESET ROLE");
      await tx.unsafe(
        "ALTER POLICY technical_scope_managed_task_select ON activities USING(" +
          policy.expression +
          ")",
      );
    });
  }
});
it("technical followups SQL private policy preserves invalid JWT role denials", async () => {
  for (const role of [null, "service_role"]) {
    await f.subject(async (tx) => {
      const request = await f.create(tx);
      await tx.unsafe("RESET ROLE");
      await tx`insert into job_role_permission_overrides(workspace_id,role_id,permission_key,effect)values(${f.ids.W},${f.ids.Q},'techsales.tasks.view.workspace','grant')`;
      const [policy] =
        await tx`select pg_get_expr(polqual,polrelid) expression from pg_policy where polname='technical_scope_managed_task_select'and polrelid='activities'::regclass`;
      await f.claims(tx, f.ids.O);
      await tx`select set_config('request.jwt.claims',${JSON.stringify({ sub: f.ids.O, role })},true)`;
      const current = await tx`select id from activities where id=${request.task.id}`;
      expect(current).toHaveLength(0);
      await tx.unsafe("RESET ROLE");
      await tx.unsafe(
        "ALTER POLICY technical_scope_managed_task_select ON activities USING(public.deal_technical_scope_task_visible(workspace_id,id))",
      );
      await tx.unsafe("SET LOCAL ROLE authenticated");
      expect(await tx`select id from activities where id=${request.task.id}`).toEqual(current);
      await tx.unsafe("RESET ROLE");
      await tx.unsafe(
        "ALTER POLICY technical_scope_managed_task_select ON activities USING(" +
          policy.expression +
          ")",
      );
    });
  }
});
