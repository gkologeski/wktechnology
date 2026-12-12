import { describe, expect, it } from "vitest";
import {
  calendarMasterId,
  calendarCancellationFilter,
  isConfirmedCalendarAbsence,
} from "./cancellation";
describe("calendar cancellations", () => {
  it("matches the master, explicit children and escaped legacy suffix", () => {
    expect(calendarCancellationFilter("49gmj5uqn098se9iqe9g78853p")).toBe(
      "provider_event_id.eq.49gmj5uqn098se9iqe9g78853p,recurring_event_id.eq.49gmj5uqn098se9iqe9g78853p,provider_event_id.like.49gmj5uqn098se9iqe9g78853p\\_%",
    );
  });
  it("a cancelled instance does not remove siblings", () => {
    const id = "49gmj5uqn098se9iqe9g78853p_20270304T140000Z";
    expect(calendarMasterId(id)).toBe("49gmj5uqn098se9iqe9g78853p");
    expect(calendarCancellationFilter(id)).toBe(`provider_event_id.eq.${id}`);
  });
  it("rejects filter injection", () =>
    expect(() => calendarCancellationFilter("x,owner_id.neq.y")).toThrow());
  it("accepts definitive absence only from a readable calendar", () => {
    expect(isConfirmedCalendarAbsence(200, 404)).toBe(true);
    expect(isConfirmedCalendarAbsence(200, 410)).toBe(true);
    expect(isConfirmedCalendarAbsence(200, 200, "cancelled")).toBe(true);
  });
  it("never treats permission, rate, server or transport failures as removal", () => {
    for (const code of [0, 401, 403, 429, 500])
      expect(isConfirmedCalendarAbsence(200, code)).toBe(false);
    expect(isConfirmedCalendarAbsence(404, 404)).toBe(false);
    expect(isConfirmedCalendarAbsence(403, 404)).toBe(false);
    expect(isConfirmedCalendarAbsence(200, 200, "confirmed")).toBe(false);
  });
});
