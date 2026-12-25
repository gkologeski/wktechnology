import { afterEach, describe, expect, it, vi } from "vitest";
import { checkUploadWindow, uploadWindowClosed } from "./upload-window.server";

afterEach(() => vi.useRealTimers());

describe("fixed upload suspension window of 23/12/2026", () => {
  it("is closed only inside the window and fails closed on an invalid clock", () => {
    expect(uploadWindowClosed(Date.parse("2026-12-23T17:21:59-03:00"))).toBe(false);
    expect(uploadWindowClosed(Date.parse("2026-12-23T17:22:00-03:00"))).toBe(true);
    expect(uploadWindowClosed(Date.parse("2026-12-23T23:58:59-03:00"))).toBe(true);
    expect(uploadWindowClosed(Date.parse("2026-12-23T23:59:00-03:00"))).toBe(false);
    expect(uploadWindowClosed(Number.NaN)).toBe(true);
  });

  it("refuses the upload inside the window and lets it through outside", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-23T18:00:00-03:00"));
    expect(() => checkUploadWindow()).toThrow("temporariamente suspensa");
    vi.setSystemTime(new Date("2026-12-25T12:00:00-03:00"));
    expect(() => checkUploadWindow()).not.toThrow();
  });
});
