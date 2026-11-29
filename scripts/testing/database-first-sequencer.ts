import { BaseSequencer, type TestSpecification } from "vitest/node";
import { posix, win32 } from "node:path";
import historicalDurations from "./ci-suite-durations.json";

type DurationHints = Readonly<Record<string, number>>;
const MODULE_OVERHEAD_MS = 500;
const UNKNOWN_MODULE_MS = 1000;
const UNKNOWN_DATABASE_MS = 10_000;
const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const databaseFile = (file: string) =>
  /(?:^|[-.])(?:postgres|postgrest)(?:[-.])/i.test(file.split(/[\\/]/).at(-1) ?? "");

/** Root-relative hints cannot collide with a sibling checkout or an external file. */
export function timingPath(moduleId: string, root: string): string {
  const api = /^(?:[a-z]:[\\/]|\\\\)/i.test(root) ? win32 : posix;
  const file = api.resolve(root, moduleId);
  const relative = api.relative(api.resolve(root), file).replaceAll("\\", "/");
  return relative && relative !== ".." && !relative.startsWith("../") && !api.isAbsolute(relative)
    ? relative
    : `external:${file.replaceAll("\\", "/")}`;
}

/** Unknown modules still run. Conservative estimates affect allocation only. */
export function estimatedSuiteCost(path: string, hints: DurationHints): number {
  const measured = Object.hasOwn(hints, path) ? hints[path] : undefined;
  const duration =
    typeof measured === "number" && Number.isFinite(measured) && measured > 0
      ? measured
      : databaseFile(path)
        ? UNKNOWN_DATABASE_MS
        : UNKNOWN_MODULE_MS;
  // JSON module timings omit part of collection/setup. A common per-module
  // allowance prevents cheap modules from becoming a zero-cost tail.
  return duration + MODULE_OVERHEAD_MS;
}

/** Longest-processing-time allocation of the actual discovered specifications. */
export function partitionSuites(
  files: readonly TestSpecification[],
  root: string,
  count: number,
  hints: DurationHints = historicalDurations.duration_ms,
): TestSpecification[][] {
  if (!Number.isInteger(count) || count < 1) throw new Error("Invalid shard count");
  const bins = Array.from({ length: count }, (_, index) => ({
    index,
    cost: 0,
    files: [] as TestSpecification[],
  }));
  const weighted = files
    .map((specification) => {
      const path = timingPath(specification.moduleId, root);
      return {
        specification,
        cost: estimatedSuiteCost(path, hints),
        identity: JSON.stringify([
          path,
          specification.project.name,
          specification.pool,
          specification.project.config.sequence.groupOrder ?? 0,
          specification.testLines,
          specification.testIds,
          String(specification.testNamePattern ?? ""),
        ]),
      };
    })
    .sort((a, b) => b.cost - a.cost || compare(a.identity, b.identity));
  for (const item of weighted) {
    const bin = bins.reduce((least, candidate) =>
      candidate.cost < least.cost ||
      (candidate.cost === least.cost && candidate.files.length < least.files.length)
        ? candidate
        : least,
    );
    bin.files.push(item.specification);
    bin.cost += item.cost;
  }
  return bins.map((bin) => bin.files);
}

// Start suites that own disposable database processes before inexpensive files,
// so database startup/cleanup does not become a lone tail on an otherwise idle
// worker. Allocation uses duration hints, never prior outcomes or cached tests;
// collection, pools, isolation, cases, timeouts and CLI shard identity stay intact.
// Preserve explicit sequence.groupOrder and base order within each resource group.
export default class DatabaseFirstSequencer extends BaseSequencer {
  async shard(files: TestSpecification[]): Promise<TestSpecification[]> {
    const shard = this.ctx.config.shard;
    if (!shard) return [...files];
    if (!Number.isInteger(shard.index) || shard.index < 1 || shard.index > shard.count)
      throw new Error("Invalid shard index");
    return partitionSuites(files, this.ctx.config.root, shard.count)[shard.index - 1];
  }
  async sort(files: TestSpecification[]): Promise<TestSpecification[]> {
    const ordered = await super.sort(files);
    const prioritized: TestSpecification[] = [];
    const database: TestSpecification[] = [];
    const other: TestSpecification[] = [];
    let currentGroup: number | undefined;
    for (const specification of ordered) {
      const groupOrder = specification.project.config.sequence.groupOrder ?? 0;
      if (currentGroup !== undefined && groupOrder !== currentGroup) {
        prioritized.push(...database, ...other);
        database.length = 0;
        other.length = 0;
      }
      currentGroup = groupOrder;
      const group = databaseFile(specification.moduleId) ? database : other;
      group.push(specification);
    }
    return [...prioritized, ...database, ...other];
  }
}
