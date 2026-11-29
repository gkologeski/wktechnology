import { describe, expect, it } from "vitest";
import { routeBreadcrumbs } from "./breadcrumb-labels";
const id = "10000000-0000-4000-8000-000000000001";
describe("technical scope breadcrumb isolation", () => {
  it("returns technical-only navigation to the queue without full-deal ancestor links", () => {
    expect(routeBreadcrumbs(`/deals/${id}/technical-scope`)).toEqual([
      { label: "Solicitações técnicas", href: "/technical-scope", isLast: false },
      { label: "Escopo do negócio", href: `/deals/${id}/technical-scope`, isLast: true },
    ]);
  });
  it("preserves the ordinary deal trail", () => {
    expect(routeBreadcrumbs(`/deals/${id}`)).toEqual([
      { label: "Negócios", href: "/deals", isLast: false },
      { label: "Detalhes", href: `/deals/${id}`, isLast: true },
    ]);
  });
  it("does not apply the technical shortcut to unrelated or malformed record paths", () => {
    expect(routeBreadcrumbs(`/deals/${id}/technical-scope/nested`)[0]!.href).toBe("/deals");
    expect(routeBreadcrumbs("/deals/not-an-id/technical-scope")[0]!.href).toBe("/deals");
  });
  it("labels the neutral technical queue in Portuguese", () => {
    expect(routeBreadcrumbs("/technical-scope")).toEqual([
      { label: "Solicitações técnicas", href: "/technical-scope", isLast: true },
    ]);
  });
});
