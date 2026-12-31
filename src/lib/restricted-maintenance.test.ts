import { expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { withServerTransport, requireRestrictedTransport } from "./restricted.server";
it("rejects a missing binding, secret string or incomplete binding before invoking any method", async () => {
  const issue = vi.fn();
  for (const service of [undefined, "fixture", { issue }]) {
    await withServerTransport({ RESTRICTED_RESERVATIONS: service }, async () => {
      await Promise.resolve();
      expect(() => requireRestrictedTransport()).toThrow("Missing restricted transport");
    });
  }
  expect(issue).not.toHaveBeenCalled();
});
for (const [file, rpc] of [
  ["contracts/legacy.server", "contract_legacy_evidence_reserve"],
  ["hiring/requests/operations.functions", "hiring_fiscal_reserve"],
]) {
  it("checks transport before reservation " + rpc, () => {
    const body = readFileSync("src/lib/" + file + ".ts", "utf8");
    const gate = body.indexOf(".requireRestrictedTransport()");
    expect(gate).toBeGreaterThan(0);
    expect(body.indexOf('"' + rpc + '"')).toBeGreaterThan(gate);
  });
}
