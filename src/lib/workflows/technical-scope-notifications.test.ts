import { describe, expect, it, vi } from "vitest";
import {
  TECHNICAL_SCOPE_EVENT_KEYS,
  TECHNICAL_SCOPE_NOTIFICATION_FIELDS,
  technicalScopeActionProblem,
} from "./technical-scope-events";
import { SaveSchema } from "./schemas";
import {
  workflowNotificationTriggerMatches,
  workflowNotificationEventTrigger,
  notificationEventConfigurationProblem,
} from "./notification-events";
import { authorizeWorkflowStep, sanitizeWorkflowSnapshot } from "./engine/authorization.server";
import type { RunCtx } from "./engine/run-context";

const delivery = { channels: ["inapp", "email"], fallback: "none", priority: "normal" };
const action = () => ({
  type: "send_notification",
  title: "Pedido técnico",
  recipients: [{ kind: "source_responsible" }],
  delivery,
});
const key = "crm.technical_scope.requested";
const source = (): RunCtx => ({
  entity: "deal_technical_scope_requests",
  entityId: "request",
  workspaceId: "workspace",
  ownerId: "owner",
  workflowId: "workflow",
  workflowVersion: 1,
  runId: "run",
  notificationEventKey: key,
  before: null,
  after: { id: "request", urgent: false },
});

describe("technical scope canonical notifications", () => {
  it("exposes eight proved events with neutral fields and no commercial hydration", () => {
    expect(TECHNICAL_SCOPE_EVENT_KEYS).toHaveLength(8);
    for (const event of TECHNICAL_SCOPE_EVENT_KEYS) {
      const trigger = workflowNotificationEventTrigger(event);
      expect(
        workflowNotificationTriggerMatches(trigger, {
          entity: "deal_technical_scope_requests",
          notification_event_key: event,
        }),
      ).toBe(true);
      expect(
        workflowNotificationTriggerMatches(trigger, {
          entity: "deals",
          notification_event_key: event,
        }),
      ).toBe(false);
    }
    expect(
      workflowNotificationTriggerMatches({}, { entity: "deal_technical_scope_requests" }),
    ).toBe(false);
    expect(TECHNICAL_SCOPE_NOTIFICATION_FIELDS).not.toEqual(
      expect.arrayContaining([
        "question",
        "answers",
        "title",
        "scope_snapshot",
        "total",
        "cost_hour",
      ]),
    );
    const snapshot = sanitizeWorkflowSnapshot(
      {
        id: "request",
        urgent: true,
        question: "PRIVATE_CUSTOMER",
        answers: "PRIVATE_PROVIDER",
        total: 98765,
        scope_snapshot: { cost: 555 },
        deal: { total: 111 },
      },
      "deal_technical_scope_requests",
    );
    expect(snapshot).toEqual({ id: "request", urgent: true });
  });

  it("accepts protected app/email and urgent-only WhatsApp with explicit recipients", () => {
    const normal = action();
    const wa = {
      ...normal,
      delivery: { channels: ["inapp", "whatsapp"], fallback: "email", priority: "high" },
    };
    expect(technicalScopeActionProblem([normal], key)).toBeNull();
    expect(technicalScopeActionProblem([wa], key)).toMatch(/urgências|urgência/);
    expect(technicalScopeActionProblem([wa], "crm.technical_scope.delivery_overdue")).toBeNull();
    const branch = {
      type: "branch_if",
      filters: [{ field: "urgent", op: "eq", value: true }],
      then: [wa],
      else: [normal],
    };
    expect(technicalScopeActionProblem([branch], key)).toBeNull();
    expect(
      SaveSchema.safeParse({
        name: "Técnico",
        entity: "deal_technical_scope_requests",
        enabled: true,
        trigger: workflowNotificationEventTrigger(key),
        actions: [branch],
      }).success,
    ).toBe(true);
    expect(
      technicalScopeActionProblem([{ ...normal, recipients: [{ kind: "workflow_owner" }] }], key),
    ).toMatch(/responsável/);
    expect(technicalScopeActionProblem([{ ...normal, recipients: undefined }], key)).toMatch(
      /destinatários/,
    );
    expect(
      technicalScopeActionProblem(
        [
          {
            ...normal,
            delivery: {
              ...delivery,
              followup: { reminder: { interval_hours: 1, max_occurrences: 1 } },
            },
          },
        ],
        key,
      ),
    ).toMatch(/leitura/);
    expect(
      notificationEventConfigurationProblem(key, { type: "send_notification", title: "{{total}}" }),
    ).toBeTruthy();
  });

  it("rejects corrupt direct transports and legacy recipients at the runtime boundary", async () => {
    const rpc = vi.fn(async () => ({ data: true, error: null }));
    const client = { rpc } as never;
    for (const invalid of [
      { type: "send_email", to: "third@example.test", subject: "x", body: "x" },
      { type: "webhook", url: "https://example.test" },
      { type: "set_field", field: "status", value: "ready" },
      {
        type: "update_record",
        table: "deal_technical_scope_requests",
        id: "request",
        fields: { status: "ready" },
      },
      {
        type: "branch_if",
        filters: [{ logic: "or", conditions: [{ field: "total", op: "gt", value: 0 }] }],
        then: [action()],
        else: [],
      },
      { ...action(), user_id: "e03f2780-a780-4b28-b8a6-817299606bd3" },
      { ...action(), recipients: [{ kind: "user", id: "e03f2780-a780-4b28-b8a6-817299606bd3" }] },
    ]) {
      await expect(authorizeWorkflowStep(client, source(), invalid as never)).rejects.toThrow();
    }
    expect(rpc).not.toHaveBeenCalled();
    await authorizeWorkflowStep(client, source(), action() as never);
    expect(rpc).toHaveBeenCalledWith(
      "sales_worker_authorize",
      expect.objectContaining({
        p_refs: expect.arrayContaining([
          { record_table: "deal_technical_scope_requests", id: "request" },
        ]),
      }),
    );
  });
});
