import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { MOBILE_PILOT_ATTEMPT_LIMIT, MOBILE_PILOT_CREDIT_LIMIT } from "./apollo-mobile-5000";

it("mantém dez tentativas e noventa créditos na mesma fronteira que o banco", () => {
  expect(MOBILE_PILOT_ATTEMPT_LIMIT).toBe(10);
  expect(MOBILE_PILOT_CREDIT_LIMIT).toBe(90);
  const sql = readFileSync(
    new URL("../../../drizzle/migrations/0490_apollo_mobile_pilot_cap.sql", import.meta.url),
    "utf8",
  );
  expect(sql).toContain(`check (slot <= ${MOBILE_PILOT_ATTEMPT_LIMIT})`);
  expect(sql).toContain(`if next_slot > ${MOBILE_PILOT_ATTEMPT_LIMIT} then return null`);
});
