import { describe, expect, it } from "vitest";
import { BaseSequencer, type TestSpecification, type Vitest } from "vitest/node";
import DatabaseFirstSequencer, {
  estimatedSuiteCost,
  partitionSuites,
  timingPath,
} from "../../../scripts/testing/database-first-sequencer";
import historicalDurations from "../../../scripts/testing/ci-suite-durations.json";

// Minimal data-only runner context exercises Vitest's real base sort/shard.
// No test execution, database behavior or authorization decision is simulated.
function context(sizes: Record<string, number> = {}): Vitest {
  return {
    config: { root: "/workspace", shard: { index: 1, count: 2 } },
    cache: {
      getFileTestResults: () => undefined,
      getFileStats: (key: string) => ({ size: sizes[key] ?? 0 }),
    },
  } as unknown as Vitest;
}
function specification(moduleId: string, project = "isolated", pool = "threads", groupOrder = 0) {
  return Object.freeze({
    moduleId,
    project: {
      name: project,
      config: { name: project, sequence: { groupOrder }, isolate: true },
    },
    pool,
    testLines: [17],
    testIds: ["selected-case"],
    testNamePattern: /selected/,
  }) as unknown as TestSpecification;
}

describe("database-first sequencer", () => {
  it("uses the real base order and moves expensive database startup ahead of the tail", async () => {
    const unitLarge = specification("/workspace/unit-large.test.ts");
    const databaseLarge = specification("/workspace/large-postgres.test.ts");
    const unitSmall = specification("/workspace/unit-small.test.ts");
    const databaseSmall = specification("/workspace/connection-postgres.test.ts");
    const ctx = context({
      "isolated:unit-large.test.ts": 600,
      "isolated:large-postgres.test.ts": 400,
      "isolated:unit-small.test.ts": 200,
      "isolated:connection-postgres.test.ts": 100,
    });
    const files = [databaseSmall, unitSmall, databaseLarge, unitLarge];
    expect(await new BaseSequencer(ctx).sort(files)).toEqual([
      unitLarge,
      databaseLarge,
      unitSmall,
      databaseSmall,
    ]);
    expect(await new DatabaseFirstSequencer(ctx).sort(files)).toEqual([
      databaseLarge,
      databaseSmall,
      unitLarge,
      unitSmall,
    ]);
  });

  it("keeps every specification reference and duplicate without mutating the input or metadata", async () => {
    const unit = specification("/workspace/shared.test.ts");
    const database = specification("/workspace/shared-postgres.test.ts");
    const otherProject = specification(database.moduleId, "process-timezone", "forks");
    const files = Object.freeze([unit, database, otherProject, database]);
    const snapshot = [...files];
    const sorted = await new DatabaseFirstSequencer(context()).sort(
      files as unknown as TestSpecification[],
    );
    expect(sorted).toHaveLength(files.length);
    for (const reference of files)
      expect(sorted.filter((item) => item === reference)).toHaveLength(
        files.filter((item) => item === reference).length,
      );
    expect(files).toEqual(snapshot);
    expect(sorted).not.toBe(files);
    expect(otherProject.pool).toBe("forks");
    expect(otherProject.testLines).toEqual([17]);
    expect(otherProject.testIds).toEqual(["selected-case"]);
    expect(otherProject.testNamePattern).toEqual(/selected/);
  });

  it("recognizes database basename tokens on Windows and Unix without matching directory names", async () => {
    const directory = specification("/workspace/postgres/ordinary.test.ts");
    const windows = specification("C:\\workspace\\lib\\permission-postgres-ci.test.ts");
    const unknown = specification("/workspace/postgresql-tooling.test.ts");
    const postgrest = specification("/workspace/postgrest-client.test.ts");
    const postgres = specification("/workspace/postgres.test.ts");
    const other = specification("/workspace/ordinary.test.ts");
    const files = [directory, windows, unknown, postgrest, postgres, other];
    const sorted = await new DatabaseFirstSequencer(context()).sort(files);
    expect(sorted).toEqual([windows, postgrest, postgres, directory, unknown, other]);
  });

  it("prioritizes within explicit project groups without crossing a group boundary", async () => {
    const earlyUnit = specification("/workspace/early.test.ts", "early", "forks", -1);
    const unit = specification("/workspace/unit.test.ts");
    const database = specification("/workspace/db-postgres.test.ts");
    const lateUnit = specification("/workspace/late.test.ts", "late", "forks", 2);
    const lateDatabase = specification("/workspace/late-postgrest.test.ts", "late", "forks", 2);
    const files = [lateUnit, unit, lateDatabase, earlyUnit, database];
    expect(await new DatabaseFirstSequencer(context()).sort(files)).toEqual([
      earlyUnit,
      database,
      unit,
      lateDatabase,
      lateUnit,
    ]);
    expect(files).toEqual([lateUnit, unit, lateDatabase, earlyUnit, database]);
  });

  it.each([
    { paths: [] },
    { paths: ["/workspace/one.test.ts", "/workspace/two.test.ts"] },
    { paths: ["/workspace/one-postgres.test.ts", "/workspace/two-postgrest.test.ts"] },
  ])(
    "preserves the base order when all files belong to one resource group: $paths",
    async ({ paths }) => {
      const files = paths.map((path) => specification(path));
      const ctx = context();
      expect(await new DatabaseFirstSequencer(ctx).sort(files)).toEqual(
        await new BaseSequencer(ctx).sort(files),
      );
    },
  );

  it("uses duration allocation for the requested CLI shard without changing its selected specifications", async () => {
    const files = [
      specification("/workspace/a.test.ts"),
      specification("/workspace/b-postgres.test.ts"),
      specification("/workspace/c.test.ts"),
      specification("/workspace/d-postgrest.test.ts"),
    ];
    const ctx = context();
    const allocated = partitionSuites(files, ctx.config.root, 2);
    expect(await new DatabaseFirstSequencer(ctx).shard(files)).toEqual(allocated[0]);
    ctx.config.shard = { index: 2, count: 2 };
    expect(await new DatabaseFirstSequencer(ctx).shard(files)).toEqual(allocated[1]);
    expect(new Set(allocated.flat())).toEqual(new Set(files));
    expect(allocated.flat()).toHaveLength(files.length);
  });
});

describe("historical duration shard allocation", () => {
  const ids = (bins: TestSpecification[][]) =>
    bins.map((bin) => bin.map((file) => timingPath(file.moduleId, "/workspace")));
  it("partitions every discovered specification exactly once across all four shards", () => {
    const files = Object.freeze(
      Array.from({ length: 81 }, (_, index) =>
        specification(`/workspace/src/${index}-suite.test.ts`),
      ),
    );
    const bins = partitionSuites(files, "/workspace", 4, {});
    const flat = bins.flat();
    expect(bins).toHaveLength(4);
    expect(flat).toHaveLength(files.length);
    expect(new Set(flat)).toEqual(new Set(files));
    for (const file of files) expect(flat.filter((item) => item === file)).toHaveLength(1);
    expect(files).toHaveLength(81);
    expect(bins.every((bin) => bin.length > 0)).toBe(true);
  });
  it("is deterministic despite discovery order and never allocates a historical-only file", () => {
    const files = Array.from({ length: 29 }, (_, index) =>
      specification(`/workspace/src/${index}-suite.test.ts`),
    );
    const hints = Object.fromEntries(
      files.map((file, index) => [timingPath(file.moduleId, "/workspace"), index * 197 + 1]),
    );
    hints["src/deleted-or-renamed.test.ts"] = 900_000;
    const normal = ids(partitionSuites(files, "/workspace", 4, hints));
    const reversed = ids(partitionSuites([...files].reverse(), "/workspace", 4, hints));
    expect(reversed).toEqual(normal);
    expect(normal.flat()).not.toContain("src/deleted-or-renamed.test.ts");
    expect(normal.flat()).toHaveLength(files.length);
  });
  it("distributes the four largest database fixtures before filling their remaining capacity", () => {
    const weights = {
      "src/one-postgres.test.ts": 36_000,
      "src/two-postgres.test.ts": 34_000,
      "src/three-postgres.test.ts": 32_000,
      "src/four-postgres.test.ts": 28_000,
    };
    const files = [
      ...Object.keys(weights),
      ...Array.from({ length: 80 }, (_, index) => `src/unit-${index}.test.ts`),
    ].map((file) => specification(`/workspace/${file}`));
    const bins = partitionSuites(files, "/workspace", 4, weights);
    expect(
      bins.every(
        (bin) => bin.filter((file) => file.moduleId.includes("-postgres.test.ts")).length === 1,
      ),
    ).toBe(true);
    const loads = bins.map((bin) =>
      bin.reduce(
        (sum, file) => sum + estimatedSuiteCost(timingPath(file.moduleId, "/workspace"), weights),
        0,
      ),
    );
    expect(Math.max(...loads) - Math.min(...loads)).toBeLessThanOrEqual(1500);
  });
  it("balances the genuine 842-module measurement without turning it into a test inventory", () => {
    const weights = historicalDurations.duration_ms;
    const files = Object.keys(weights).map((file) => specification(`/workspace/${file}`));
    expect(files).toHaveLength(842);
    const bins = partitionSuites(files, "/workspace", 4);
    const loads = bins.map((bin) =>
      bin.reduce(
        (sum, file) => sum + estimatedSuiteCost(timingPath(file.moduleId, "/workspace"), weights),
        0,
      ),
    );
    expect(Math.max(...loads) - Math.min(...loads)).toBeLessThanOrEqual(1000);
    const newFile = specification("/workspace/src/future-feature.test.ts");
    expect(partitionSuites([...files, newFile], "/workspace", 4).flat()).toHaveLength(843);
    expect(partitionSuites([...files, newFile], "/workspace", 4).flat()).toContain(newFile);
  });
  it("uses stable conservative costs for new modules and ignores unusable timing values", () => {
    expect(estimatedSuiteCost("src/new.test.ts", {})).toBeGreaterThanOrEqual(1000);
    expect(estimatedSuiteCost("src/new-postgres.test.ts", {})).toBeGreaterThan(
      estimatedSuiteCost("src/new.test.ts", {}),
    );
    expect(estimatedSuiteCost("src/new.test.ts", { "src/new.test.ts": 1 })).toBeGreaterThan(1);
    for (const invalid of [0, -1, Number.NaN, Number.POSITIVE_INFINITY])
      expect(estimatedSuiteCost("src/new.test.ts", { "src/new.test.ts": invalid })).toBe(
        estimatedSuiteCost("src/new.test.ts", {}),
      );
    const files = [
      specification("/workspace/src/new.test.ts"),
      specification("/workspace/src/new-postgres.test.ts"),
    ];
    expect(new Set(partitionSuites(files, "/workspace", 4, {}).flat())).toEqual(new Set(files));
  });
  it("preserves project groups, pools, filters and duplicate references through allocation and sort", async () => {
    const early = specification("/workspace/src/early.test.ts", "early", "forks", -1);
    const normal = specification("/workspace/src/normal.test.ts");
    const late = specification("/workspace/src/late-postgres.test.ts", "late", "forks", 3);
    const files = Object.freeze([late, early, normal, normal]);
    const bins = partitionSuites(files, "/workspace", 4, {});
    expect(bins.flat().filter((file) => file === normal)).toHaveLength(2);
    const sorted = await new DatabaseFirstSequencer(context()).sort(bins.flat());
    expect(sorted.map((file) => file.project.config.sequence.groupOrder)).toEqual([-1, 0, 0, 3]);
    expect(late.pool).toBe("forks");
    expect(late.testLines).toEqual([17]);
    expect(late.testIds).toEqual(["selected-case"]);
    expect(late.testNamePattern).toEqual(/selected/);
    expect(files).toEqual([late, early, normal, normal]);
  });
  it("normalizes checkout-relative timing identities on Unix and Windows without sibling collisions", () => {
    expect(timingPath("/workspace/src/a.test.ts", "/workspace/")).toBe("src/a.test.ts");
    expect(timingPath("src/a.test.ts", "/other-checkout")).toBe("src/a.test.ts");
    expect(timingPath("C:\\workspace\\src\\a.test.ts", "C:\\workspace")).toBe("src/a.test.ts");
    expect(timingPath("C:/workspace/src/a.test.ts", "C:\\workspace")).toBe("src/a.test.ts");
    expect(timingPath("/workspace-sibling/src/a.test.ts", "/workspace")).not.toBe("src/a.test.ts");
    expect(timingPath("../src/a.test.ts", "/workspace")).not.toBe("src/a.test.ts");
  });
  it("keeps every file for an unsharded run and fails closed for invalid shard coordinates", async () => {
    const files = [specification("/workspace/src/one.test.ts")];
    const ctx = context();
    ctx.config.shard = undefined;
    expect(await new DatabaseFirstSequencer(ctx).shard(files)).toEqual(files);
    ctx.config.shard = { index: 5, count: 4 };
    await expect(new DatabaseFirstSequencer(ctx).shard(files)).rejects.toThrow(
      "Invalid shard index",
    );
    expect(() => partitionSuites(files, "/workspace", 0)).toThrow("Invalid shard count");
  });
  it("stores only positive duration metadata with genuine artifact provenance", () => {
    expect(Object.keys(historicalDurations).sort()).toEqual([
      "duration_ms",
      "provenance",
      "schema_version",
    ]);
    expect(historicalDurations.provenance.github_run_id).toBe("48589263865");
    expect(historicalDurations.provenance.commit).toMatch(/^[a-f0-9]{40}$/);
    expect(historicalDurations.provenance.artifact_sha256).toBe(
      "6746598ac9d5bcd2da8df27381fc159ff454fcca640c963df2d5d378ca38e758",
    );
    expect(
      Object.entries(historicalDurations.duration_ms).every(
        ([path, value]) =>
          path.startsWith("src/") &&
          path.endsWith(".test.ts") &&
          !path.split("/").includes("..") &&
          Number.isInteger(value) &&
          value > 0,
      ),
    ).toBe(true);
  });
});
