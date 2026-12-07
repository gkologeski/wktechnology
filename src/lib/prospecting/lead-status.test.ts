import { describe, expect, it } from "vitest";
import { sanitizeLeadStatusFilter } from "./lead-status";

describe("sanitizeLeadStatusFilter", () => {
  it("mantém status válidos e descarta inexistentes", () => {
    expect(sanitizeLeadStatusFilter(["new", "working", "contacted", "qualified"])).toEqual([
      "new",
      "contacted",
      "qualified",
    ]);
  });
  it("sem nenhum válido volta ao padrão", () => {
    expect(sanitizeLeadStatusFilter(["working", "lost"])).toBeNull();
    expect(sanitizeLeadStatusFilter(undefined)).toBeNull();
  });
});
