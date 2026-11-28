import { describe, it, expect } from "vitest";
import { canViewSalesRoute, salesRouteResources } from "./sales-route-map";
describe("shared areas follow the permission matrix", () => {
  it("requires workspace view for configuration, without accepting unrelated own scope", () => {
    expect(
      canViewSalesRoute("/settings/permissions", new Set(["system.roles.view.own"]), true),
    ).toBe(false);
    expect(
      canViewSalesRoute("/settings/permissions", new Set(["system.roles.view.workspace"]), true),
    ).toBe(true);
    expect(
      canViewSalesRoute("/settings/branding", new Set(["system.branding.update.workspace"]), true),
    ).toBe(false);
    expect(
      canViewSalesRoute("/settings/branding", new Set(["system.branding.view.workspace"]), false),
    ).toBe(false);
  });
  it("preserves record scopes and keeps personal MFA outside workspace configuration gates", () => {
    expect(canViewSalesRoute("/files", new Set(["system.files.view.own"]), true)).toBe(true);
    expect(canViewSalesRoute("/files", new Set(), true)).toBe(false);
    expect(salesRouteResources("/settings/security")).toBeUndefined();
    expect(salesRouteResources("/settings/integrations/ai?tab=credentials")).toEqual([
      "system.ai_settings",
    ]);
  });
});

it("personal LinkedIn URL uses its own resource rather than integration administration", () => {
  expect(salesRouteResources("/settings/integrations/linkedin")).toEqual(["system.linkedin"]);
  expect(
    canViewSalesRoute(
      "/settings/integrations/linkedin",
      new Set(["system.linkedin.view.own"]),
      true,
    ),
  ).toBe(true);
  expect(
    canViewSalesRoute(
      "/settings/integrations/linkedin",
      new Set(["system.integrations.view.workspace"]),
      true,
    ),
  ).toBe(false);
  expect(
    canViewSalesRoute(
      "/settings/integrations/linkedin",
      new Set(["system.linkedin.manage.own"]),
      true,
    ),
  ).toBe(false);
  expect(
    canViewSalesRoute(
      "/settings/integrations/linkedin",
      new Set(["system.linkedin.view.own"]),
      false,
    ),
  ).toBe(false);
});

it("technical scope projection uses its own gate without granting broad deal access", () => {
  const url = "/deals/11111111-1111-4111-8111-111111111111/technical-scope";
  expect(salesRouteResources(url)).toEqual([
    "techsales.technical_scope",
    "techsales.technical_scope_reply",
  ]);
  expect(canViewSalesRoute(url, new Set(["techsales.technical_scope_reply.view.own"]), true)).toBe(
    true,
  );
  expect(canViewSalesRoute(url, new Set(["techsales.deals.view.workspace"]), true)).toBe(false);
  expect(canViewSalesRoute(url, new Set(["techsales.technical_scope_reply.view.own"]), false)).toBe(
    false,
  );
  expect(salesRouteResources("/deals/11111111-1111-4111-8111-111111111111")).toEqual([
    "techsales.deals",
  ]);
  expect(salesRouteResources(`${url}/anything`)).toEqual(["techsales.deals"]);
  expect(salesRouteResources("/deals/not-a-uuid/technical-scope")).toEqual(["techsales.deals"]);
});
