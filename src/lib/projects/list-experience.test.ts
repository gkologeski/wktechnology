import { describe, expect, it } from "vitest";
import { listViewMode, listViewPreferenceKey, parseEstimatedHours } from "./list-experience";
import { taskStatusGroups } from "./task-status-groups";

describe("list experience", () => {
  it("defaults to grouped list and preserves all six existing views", () => {
    expect(listViewMode(undefined)).toBe("list");
    for (const mode of ["list", "board", "calendar", "table", "timeline", "workload"]) {
      expect(listViewMode(mode)).toBe(mode);
    }
    expect(listViewMode("unknown")).toBe("list");
  });
  it("isolates preferences by user workspace and list", () => {
    const key = listViewPreferenceKey("a", "wk", "one");
    expect(key).not.toBe(listViewPreferenceKey("b", "wk", "one"));
    expect(key).not.toBe(listViewPreferenceKey("a", "other", "one"));
    expect(key).not.toBe(listViewPreferenceKey("a", "wk", "two"));
  });
  it("keeps orphan tasks visible without modifying their status", () => {
    const tasks = [
      { id: "a", custom_status_id: "todo" },
      { id: "b", custom_status_id: "old" },
    ];
    const grouped = taskStatusGroups([{ id: "todo" }], tasks);
    expect(grouped.byStatus.get("todo")?.map((task) => task.id)).toEqual(["a"]);
    expect(grouped.unclassified.map((task) => task.id)).toEqual(["b"]);
    expect(tasks[1]?.custom_status_id).toBe("old");
  });
  it("clears estimates and accepts decimal comma without negative hours", () => {
    expect(parseEstimatedHours("")).toBeNull();
    expect(parseEstimatedHours("1,5")).toBe(1.5);
    expect(parseEstimatedHours("0")).toBe(0);
    expect(() => parseEstimatedHours("-1")).toThrow();
    expect(() => parseEstimatedHours("abc")).toThrow();
  });
});
