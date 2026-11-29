import { afterAll, beforeAll, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import {
  createTechnicalScopeFixture,
  type TechnicalScopeFixture,
} from "../../../tests/fixtures/technical-scope-notifications";
import {
  installTechnicalScopeNotificationBridge,
  grantTechnicalNotificationSetup,
  activateTechnicalNotifications,
  dispatchTechnicalOccurrence,
  serviceClaims,
} from "../../../tests/fixtures/technical-scope-notification-bridge";
let fixture: TechnicalScopeFixture;
let original: Awaited<ReturnType<typeof installTechnicalScopeNotificationBridge>>;
beforeAll(async () => {
  fixture = await createTechnicalScopeFixture();
  original = await installTechnicalScopeNotificationBridge(fixture);
}, 90000);
afterAll(async () => {
  await fixture?.close();
});

it("technical notices activate only in the current workspace through canonical RLS without changing policies or user edits", async () => {
  const { db, ids, subject, claims } = fixture;
  await subject(async (tx) => {
    await tx.unsafe("RESET ROLE");
    await grantTechnicalNotificationSetup(tx, fixture);
    await claims(tx, ids.U);
    const first = await activateTechnicalNotifications(tx, fixture);
    expect(first.enabled).toBe(true);
    expect(first.workflows).toHaveLength(8);
    expect(first.readiness.email.status).toBe("disabled");
    expect(first.readiness.whatsapp.status).toBe("disabled");
    const second = await activateTechnicalNotifications(tx, fixture);
    expect(second.workflows.map((x: { id: string }) => x.id)).toEqual(
      first.workflows.map((x: { id: string }) => x.id),
    );
    await expect(
      tx.savepoint(
        async (nested) =>
          nested`select deal_technical_scope_notifications_activate(${ids.B}::uuid,${randomUUID()}::uuid)`,
      ),
    ).rejects.toThrow(/workspace/);
    await tx.unsafe("RESET ROLE");
    expect((await tx`select count(*) n from notification_delivery_policies`)[0].n).toBe("0");
    expect((await tx`select count(*) n from notification_delivery_consents`)[0].n).toBe("0");
    await tx`update workflows set name='User changed rule' where id=${first.workflows[0].id}`;
    await claims(tx, ids.U);
    await expect(
      tx.savepoint(async (nested) => activateTechnicalNotifications(nested, fixture)),
    ).rejects.toThrow(/alterada/);
  });
  await subject(async (tx) => {
    await expect(
      tx.savepoint(async (nested) => activateTechnicalNotifications(nested, fixture)),
    ).rejects.toThrow(/permissão|ativação/i);
  });
  void db;
});

it("technical notices use current assigned request RLS without granting CRM or another workspace access", async () => {
  const { ids, subject, claims, create } = fixture;
  await subject(async (tx) => {
    const request = await create(tx);
    await tx.unsafe("RESET ROLE");
    await grantTechnicalNotificationSetup(tx, fixture);
    await claims(tx, ids.U);
    await activateTechnicalNotifications(tx, fixture);
    await claims(tx, ids.O);
    expect(await tx`select id from deals where id=${ids.D}`).toHaveLength(0);
    expect(
      await tx`select id from deal_technical_scope_requests where id=${request.id}`,
    ).toHaveLength(1);
    await tx.unsafe("RESET ROLE");
    expect(
      (
        await tx`select techerp_api.notification_source_visible(${ids.W},${ids.O},'deal_technical_scope_requests',${request.id}) allowed`
      )[0].allowed,
    ).toBe(true);
    expect(
      (
        await tx`select techerp_api.notification_source_visible(${ids.W},${ids.P},'deal_technical_scope_requests',${request.id}) allowed`
      )[0].allowed,
    ).toBe(false);
    expect(
      (
        await tx`select techerp_api.notification_source_visible(${ids.B},${ids.O},'deal_technical_scope_requests',${request.id}) allowed`
      )[0].allowed,
    ).toBe(false);
    await tx`insert into job_role_permission_overrides(workspace_id,role_id,permission_key,effect)values(${ids.W},${ids.Q},'techsales.technical_scope_reply.view.own','deny') on conflict(workspace_id,role_id,permission_key)do update set effect='deny'`;
    expect(
      (
        await tx`select techerp_api.notification_source_visible(${ids.W},${ids.O},'deal_technical_scope_requests',${request.id}) allowed`
      )[0].allowed,
    ).toBe(false);
  });
});

it("technical proved dispatch is neutral and idempotent and rejects forged events or stale occurrence targets", async () => {
  const { ids, subject, claims, create } = fixture;
  await subject(async (tx) => {
    await tx.unsafe("RESET ROLE");
    await grantTechnicalNotificationSetup(tx, fixture);
    await claims(tx, ids.U);
    await activateTechnicalNotifications(tx, fixture);
    const request = await create(tx, {
      ...fixture.payload(),
      urgent: false,
      question: "QUESTION_PRIVATE_SENTINEL",
    });
    const sent = await dispatchTechnicalOccurrence(
      tx,
      fixture,
      request.id,
      "crm.technical_scope.requested",
    );
    expect(sent.result.sent).toBe(1);
    expect(sent.result.queued).toBe(1);
    const again = await dispatchTechnicalOccurrence(
      tx,
      fixture,
      request.id,
      "crm.technical_scope.requested",
    );
    expect(again.result.sent).toBe(0);
    expect(again.result.duplicate).toBeGreaterThan(0);
    await tx.unsafe("RESET ROLE");
    const notices = await tx`select id from notifications where user_id=${ids.O}`;
    await claims(tx, ids.O);
    expect(
      (await tx`select notification_center_visible(${notices[0].id}::uuid) visible`)[0].visible,
    ).toBe(true);
    const center = (
      await tx`select notification_center_lookup(${ids.W}::uuid,${tx.array(notices.map((n) => n.id))}::uuid[]) result`
    )[0].result;
    expect(center.items).toHaveLength(1);
    expect(center.items[0].moduleKey).toBe("crm");
    expect(await tx`select id from deals where id=${ids.D}`).toHaveLength(0);
    await tx.unsafe("RESET ROLE");
    const serialized =
      JSON.stringify(await tx`select title,body,link from notifications`) +
      JSON.stringify(await tx`select after from workflow_events`) +
      JSON.stringify(await tx`select payload_content_neutral from notification_delivery_intents`);
    for (const sentinel of [
      "QUESTION_PRIVATE_SENTINEL",
      "SALE_FINANCIAL_SECRET",
      "PURCHASE_MARGIN_SECRET",
      "987654.32",
    ])
      expect(serialized).not.toContain(sentinel);
    expect(serialized).toContain("/technical-scope?request=");
    await serviceClaims(tx);
    await expect(
      tx.savepoint(
        async (nested) =>
          nested`insert into workflow_events(workspace_id,owner_id,entity,entity_id,event_type,after,notification_event_key)values(${ids.W},${ids.U},'deal_technical_scope_requests',${request.id},'updated','{}','crm.technical_scope.requested')`,
      ),
    ).rejects.toThrow(/comprovada/);
    await tx.unsafe("RESET ROLE");
    await tx`update workspace_members set status='inactive' where workspace_id=${ids.W} and user_id=${ids.O}`;
    await serviceClaims(tx);
    const invalid =
      await tx`select techerp_api.notification_intent_context(${sent.intentId}::uuid,'email') result`;
    expect(invalid[0].result.allowed).toBe(false);
  });
});

it("technical deadlines ignore read receipts and stop delayed external delivery after rescheduling or completion", async () => {
  const { ids, subject, claims, create, manage } = fixture;
  await subject(async (tx) => {
    await tx.unsafe("RESET ROLE");
    await grantTechnicalNotificationSetup(tx, fixture);
    await claims(tx, ids.U);
    await activateTechnicalNotifications(tx, fixture);
    const request = await create(tx, { ...fixture.payload(), urgent: false });
    const sent = await dispatchTechnicalOccurrence(
      tx,
      fixture,
      request.id,
      "crm.technical_scope.requested",
    );
    await tx.unsafe("RESET ROLE");
    await tx`update notifications set read_at=now()`;
    expect(
      (
        await tx`select completed from activities a join deal_technical_scope_tasks t on t.activity_id=a.id where t.request_id=${request.id}`
      )[0].completed,
    ).toBe(false);
    await serviceClaims(tx);
    expect(
      (
        await tx`select techerp_api.notification_intent_context(${sent.intentId}::uuid,'email') result`
      )[0].result,
    ).toMatchObject({ allowed: false, reason: "policy_disabled" });
    await claims(tx, ids.O);
    await manage(tx, request.id, request.version, "respond_technical", {
      message: "Escopo técnico concluído e critérios de aceite detalhados para a proposta.",
      responseScope: fixture.scope(),
    });
    await serviceClaims(tx);
    expect(
      (
        await tx`select techerp_api.notification_intent_context(${sent.intentId}::uuid,'email') result`
      )[0].result.allowed,
    ).toBe(false);
    await tx.unsafe("RESET ROLE");
    expect(
      (
        await tx`select completed from activities a join deal_technical_scope_tasks t on t.activity_id=a.id where t.request_id=${request.id}`
      )[0].completed,
    ).toBe(true);
  });
});

it("technical bridge preserves installed visibility OIDs ACLs and genuine legacy deal visibility and snapshots", async () => {
  const { db, ids, subject } = fixture;
  const after =
    await db`select p.oid::text id,p.proowner::text owner,p.proacl::text acl from pg_proc p where p.oid='techerp_api.notification_source_visible(uuid,uuid,text,uuid)'::regprocedure`;
  expect(after[0]).toEqual(original.visibility);
  await subject(async (tx) => {
    await tx.unsafe("RESET ROLE");
    expect(
      (
        await tx`select techerp_api.notification_source_visible(${ids.W},${ids.U},'deals',${ids.D}) allowed`
      )[0].allowed,
    ).toBe(true);
    expect(
      (
        await tx`select techerp_api.notification_source_visible(${ids.W},${ids.O},'deals',${ids.D}) allowed`
      )[0].allowed,
    ).toBe(false);
    expect(
      (
        await tx`select techerp_api.notification_source_snapshot('deals',${ids.D},${ids.W}) result`
      )[0].result.amount,
    ).toBe(987654.32);
    expect(
      (await tx`select techerp_api.notification_business_category('crm.deal.won') category`)[0]
        .category,
    ).toBe("deal_stage");
    expect(
      (
        await tx`select techerp_api.technical_scope_actions_valid('[{"type":"send_notification","recipients":[{}],"delivery":{"channels":["inapp"]}}]','crm.technical_scope.requested') allowed`
      )[0].allowed,
    ).toBe(false);
  });
});

it("technical notification setup allows an active authorized workspace manager", async () => {
  await fixture.subject(async (tx) => {
    await tx.unsafe("RESET ROLE");
    await grantTechnicalNotificationSetup(tx, fixture);
    await fixture.claims(tx, fixture.ids.U);
    const rows =
      await tx`select deal_technical_scope_notification_setup(${fixture.ids.W}::uuid) result`;
    expect(rows[0].result.canManage).toBe(true);
  });
});
it("technical notification setup rejects missing permission", async () => {
  await fixture.subject(async (tx) => {
    await expect(
      tx.savepoint(
        async (nested) =>
          nested`select deal_technical_scope_notification_setup(${fixture.ids.W}::uuid)`,
      ),
    ).rejects.toMatchObject({ code: "42501" });
  });
});
it("technical notification activation rejects explicit deny", async () => {
  await fixture.subject(async (tx) => {
    await tx.unsafe("RESET ROLE");
    await grantTechnicalNotificationSetup(tx, fixture);
    await tx`insert into job_role_permission_overrides(workspace_id,role_id,permission_key,effect)values(${fixture.ids.W},${fixture.ids.R},'system.workflows.manage.workspace','deny') on conflict(workspace_id,role_id,permission_key)do update set effect='deny'`;
    await fixture.claims(tx, fixture.ids.U);
    await expect(
      tx.savepoint(async (nested) => activateTechnicalNotifications(nested, fixture)),
    ).rejects.toMatchObject({ code: "42501" });
  });
});
it("technical notification setup rejects foreign workspace", async () => {
  await fixture.subject(async (tx) => {
    await tx.unsafe("RESET ROLE");
    await grantTechnicalNotificationSetup(tx, fixture);
    await fixture.claims(tx, fixture.ids.U);
    await expect(
      tx.savepoint(
        async (nested) =>
          nested`select deal_technical_scope_notification_setup(${fixture.ids.B}::uuid)`,
      ),
    ).rejects.toMatchObject({ code: "42501" });
  });
});
it("technical notification setup rejects inactive membership", async () => {
  await fixture.subject(
    async (tx) => {
      await tx.unsafe("RESET ROLE");
      await grantTechnicalNotificationSetup(tx, fixture);
      await fixture.claims(tx, fixture.ids.U);
      await expect(
        tx.savepoint(
          async (nested) =>
            nested`select deal_technical_scope_notification_setup(${fixture.ids.W}::uuid)`,
        ),
      ).rejects.toMatchObject({ code: "42501" });
    },
    { inactive: true },
  );
});

it("technical overdue delivery targets late eligible backup without repeating the primary and revokes after reschedule", async () => {
  const { ids, subject, claims, create, manage } = fixture;
  await subject(async (tx) => {
    await tx.unsafe("RESET ROLE");
    await grantTechnicalNotificationSetup(tx, fixture);
    await claims(tx, ids.U);
    await activateTechnicalNotifications(tx, fixture);
    const request = await create(tx, { ...fixture.payload(), urgent: false });
    await tx.unsafe("RESET ROLE");
    await tx`update deal_technical_scope_settings set substitute_id=${ids.P} where workspace_id=${ids.W}`;
    await tx`update workspace_members set status='inactive' where workspace_id=${ids.W} and user_id=${ids.P}`;
    // Move only disposable source clock placement, never production data.
    await tx`update deal_technical_scope_requests set first_response_due_at=now()-interval '2 days',delivery_due_at=now()-interval '1 day' where id=${request.id}`;
    await serviceClaims(tx);
    expect((await tx`select deal_technical_scope_due_tick(30) result`)[0].result.enqueued).toBe(2);
    const primary = await dispatchTechnicalOccurrence(
      tx,
      fixture,
      request.id,
      "crm.technical_scope.delivery_overdue",
    );
    expect(primary.result.sent).toBe(1);
    await tx.unsafe("RESET ROLE");
    await tx`update notifications set read_at=now()`;
    await tx`update workspace_members set status='active' where workspace_id=${ids.W} and user_id=${ids.P}`;
    await serviceClaims(tx);
    expect((await tx`select deal_technical_scope_due_tick(30) result`)[0].result.enqueued).toBe(2);
    await tx.unsafe("RESET ROLE");
    const occurrences =
      await tx`select id,recipient_purpose from deal_technical_scope_occurrences where request_id=${request.id} and event_key='crm.technical_scope.delivery_overdue' order by recipient_purpose`;
    expect(occurrences).toHaveLength(2);
    const backupOccurrence = occurrences.find((o) => o.recipient_purpose === "substitute")!;
    const backup = await dispatchTechnicalOccurrence(
      tx,
      fixture,
      request.id,
      "crm.technical_scope.delivery_overdue",
      backupOccurrence.id,
    );
    expect(backup.result.sent).toBe(1);
    expect(backup.result.excluded).toBe(1);
    await tx.unsafe("RESET ROLE");
    const recipients =
      await tx`select recipient_user_id from notification_delivery_intents where event_key='crm.technical_scope.delivery_overdue' order by recipient_user_id`;
    expect(recipients.map((x) => x.recipient_user_id)).toEqual([ids.O, ids.P].sort());
    await claims(tx, ids.U);
    await manage(tx, request.id, request.version, "reschedule", {
      message: "Novo prazo técnico acordado com os responsáveis.",
      firstResponseDueAt: "2036-01-03T12:00:00Z",
      deliveryDueAt: "2036-01-04T12:00:00Z",
    });
    await serviceClaims(tx);
    for (const intent of [primary.intentId, backup.intentId])
      expect(
        (
          await tx`select techerp_api.notification_intent_context(${intent}::uuid,'whatsapp') result`
        )[0].result.allowed,
      ).toBe(false);
  });
});

it("technical activation catches up bounded current overdue occurrences once without replaying historical opening", async () => {
  const { ids, subject, claims, create } = fixture;
  await subject(async (tx) => {
    const request = await create(tx, { ...fixture.payload(), urgent: false });
    await tx.unsafe("RESET ROLE");
    await tx`update deal_technical_scope_requests set first_response_due_at=now()-interval '2 days',delivery_due_at=now()-interval '1 day' where id=${request.id}`;
    await serviceClaims(tx);
    expect((await tx`select deal_technical_scope_due_tick(30) result`)[0].result.enqueued).toBe(2);
    expect(await tx`select id from workflow_events`).toHaveLength(0);
    await tx.unsafe("RESET ROLE");
    await grantTechnicalNotificationSetup(tx, fixture);
    await claims(tx, ids.U);
    await activateTechnicalNotifications(tx, fixture);
    await serviceClaims(tx);
    const first = (await tx`select deal_technical_scope_notification_batches(1) result`)[0].result;
    expect(first.flatMap((b: { eventIds: string[] }) => b.eventIds)).toHaveLength(1);
    expect(await tx`select id from workflow_events`).toHaveLength(1);
    await tx`select deal_technical_scope_notification_batches(1)`;
    expect(await tx`select id from workflow_events`).toHaveLength(2);
    await tx`select deal_technical_scope_notification_batches(10)`;
    expect(await tx`select id from workflow_events`).toHaveLength(2);
    expect(
      await tx`select id from workflow_events where notification_event_key='crm.technical_scope.requested'`,
    ).toHaveLength(0);
    const delivered = await dispatchTechnicalOccurrence(
      tx,
      fixture,
      request.id,
      "crm.technical_scope.delivery_overdue",
    );
    expect(delivered.result.sent).toBe(1);
    await tx.unsafe("RESET ROLE");
    const timing =
      await tx`select p.occurred_at<w.last_published_at before_publish from notification_business_event_proofs p join workflows w on w.workspace_id=p.workspace_id and w.trigger#>>'{notification_event,key}'=p.event_key where p.event_key='crm.technical_scope.delivery_overdue'`;
    expect(timing[0].before_publish).toBe(true);
  });
});
