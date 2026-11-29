import { describe, expect, it } from "vitest";
import {
  technicalScopeDeadlines,
  type TechnicalScopeDeadlineInput,
} from "./technical-scope-deadlines";

const NOW = Date.parse("2026-11-28T15:00:00Z");
const request = (
  patch: Partial<TechnicalScopeDeadlineInput> = {},
): TechnicalScopeDeadlineInput => ({
  status: "requested",
  firstResponseDueAt: "2026-11-28T16:00:00Z",
  deliveryDueAt: "2026-11-30T16:00:00Z",
  firstRespondedAt: null,
  ...patch,
});

describe("technical scope deadline display", () => {
  it("shows separate pending response and delivery before their explicit deadlines", () => {
    expect(technicalScopeDeadlines(request(), NOW)).toEqual({
      first: { state: "pending", label: "Aguardando primeira resposta" },
      delivery: { state: "pending", label: "Escopo dentro do prazo" },
    });
  });
  it("turns an unanswered deadline overdue at its exact instant without treating reading as a response", () => {
    expect(
      technicalScopeDeadlines(request({ firstResponseDueAt: new Date(NOW).toISOString() }), NOW)
        .first.state,
    ).toBe("overdue");
  });
  it("stops active first-response alerts after an on-time response while delivery can still become late", () => {
    const value = technicalScopeDeadlines(
      request({
        status: "working",
        firstRespondedAt: "2026-11-28T15:30:00Z",
        deliveryDueAt: "2026-11-28T17:00:00Z",
      }),
      Date.parse("2026-11-28T18:00:00Z"),
    );
    expect(value.first.state).toBe("met");
    expect(value.delivery.state).toBe("overdue");
  });
  it("retains late first response as historical information instead of an outstanding response", () => {
    const value = technicalScopeDeadlines(
      request({ firstRespondedAt: "2026-11-28T17:00:00Z" }),
      Date.parse("2026-11-28T18:00:00Z"),
    );
    expect(value.first).toEqual({ state: "late", label: "Primeira resposta após o prazo" });
  });
  it("does not silently reset delivery while waiting for Commercial information", () => {
    const value = technicalScopeDeadlines(
      request({
        status: "clarification",
        firstRespondedAt: "2026-11-28T14:00:00Z",
        deliveryDueAt: "2026-11-28T14:30:00Z",
      }),
      NOW,
    );
    expect(value.first.state).toBe("met");
    expect(value.delivery.state).toBe("overdue");
  });
  it("does not label a Commercial-completed request as an outstanding Technical response", () => {
    const value = technicalScopeDeadlines(
      request({ status: "ready", firstResponseDueAt: "2026-11-20T12:00:00Z" }),
      NOW,
    );
    expect(value.first.state).toBe("closed");
    expect(value.delivery.state).toBe("closed");
  });
  it("shows a completed late delivery as historical rather than active overdue", () => {
    const value = technicalScopeDeadlines(
      request({
        status: "ready",
        deliveryDueAt: "2026-11-28T12:00:00Z",
        respondedAt: "2026-11-28T14:00:00Z",
      }),
      NOW,
    );
    expect(value.delivery).toEqual({ state: "late", label: "Escopo concluído após o prazo" });
  });
  it("never leaves active alerts on a cancelled request", () => {
    const value = technicalScopeDeadlines(
      request({
        status: "cancelled",
        firstResponseDueAt: "2026-11-01T12:00:00Z",
        deliveryDueAt: "2026-11-02T12:00:00Z",
      }),
      NOW,
    );
    expect(value.first.state).toBe("closed");
    expect(value.delivery.state).toBe("closed");
  });
  it("fails visibly for invalid active timestamps instead of fabricating an on-time state", () => {
    const value = technicalScopeDeadlines(
      request({ firstResponseDueAt: "invalid", deliveryDueAt: "invalid" }),
      NOW,
    );
    expect(value.first.state).toBe("unavailable");
    expect(value.delivery.state).toBe("unavailable");
    expect(technicalScopeDeadlines(request({ firstRespondedAt: "invalid" }), NOW).first.state).toBe(
      "unavailable",
    );
  });
  it("compares absolute instants across offsets", () => {
    const value = technicalScopeDeadlines(
      request({ firstResponseDueAt: "2026-11-28T12:00:00-03:00" }),
      NOW,
    );
    expect(value.first.state).toBe("overdue");
  });
  it("uses newly saved deadlines and never mutates the input", () => {
    const original = request({ deliveryDueAt: "2026-11-28T14:00:00Z" });
    const serialized = JSON.stringify(original);
    expect(technicalScopeDeadlines(original, NOW).delivery.state).toBe("overdue");
    expect(
      technicalScopeDeadlines({ ...original, deliveryDueAt: "2026-11-29T14:00:00Z" }, NOW).delivery
        .state,
    ).toBe("pending");
    expect(JSON.stringify(original)).toBe(serialized);
  });
});
