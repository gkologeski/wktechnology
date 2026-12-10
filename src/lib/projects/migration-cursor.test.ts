import { readMigrationFiles } from "drizzle-orm/migrator";
import { PgDialect } from "drizzle-orm/pg-core";
import { expect, it } from "vitest";

it("the real Drizzle runner schedules the four pending project migrations after the applied merge cursor", async () => {
  const files = readMigrationFiles({ migrationsFolder: "drizzle/migrations" });
  const marker = files.find(
    (m) => m.hash === "2e43693ddb62e91f1ceb1433422bf25ec370f0485caf790b7df030456c46ec0e",
  );
  expect(marker).toBeDefined();
  // Bound this historical regression to its immutable release, so future
  // migrations do not become part of the five-entry acceptance scenario.
  const migrations = files.filter((m) => m.folderMillis <= marker!.folderMillis);
  const applied = migrations.find(
    (m) => m.hash === "527ce1e601b23173259b81c0fa93eba1ffe3fca157c804b7dad2b80333eb8039",
  );
  expect(applied).toBeDefined();
  const executed: string[] = [];
  const dialect = new PgDialect();
  const session = {
    execute: async () => {},
    all: async () => [{ created_at: applied!.folderMillis }],
    transaction: async (callback: (tx: unknown) => Promise<void>) =>
      callback({
        execute: async (query: Parameters<typeof dialect.sqlToQuery>[0]) => {
          executed.push(dialect.sqlToQuery(query).sql);
        },
      }),
  };
  await dialect.migrate(migrations, session as never, { migrationsFolder: "drizzle/migrations" });
  // The platform can start its runner only by registering this comment-only
  // release marker. It applies after the four pending SQL files, not instead.
  expect(marker!.folderMillis).toBeGreaterThan(
    Math.max(
      ...migrations
        .filter((m) => m.folderMillis > applied!.folderMillis && m !== marker)
        .map((m) => m.folderMillis),
    ),
  );
  expect(marker!.sql.every((sql) => /^(?:\s*--[^\r\n]*(?:\r?\n|$))+\s*$/.test(sql))).toBe(true);
  const markers = [
    "project_operational_hours",
    "project_finance_authorize",
    "project_update_parties",
    "active_workspace_id",
  ];
  for (const marker of markers) expect(executed.some((sql) => sql.includes(marker))).toBe(true);
  expect(
    executed.filter((sql) => sql.includes('insert into "drizzle"."__drizzle_migrations"')),
  ).toHaveLength(5);
  expect(
    executed.some((sql) =>
      sql.includes("CREATE OR REPLACE FUNCTION merge_private.record_merge_apply"),
    ),
  ).toBe(false);
});
