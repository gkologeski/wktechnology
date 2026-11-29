// @vitest-environment jsdom
import { act, createElement, Fragment, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { WorkflowCondition, WorkflowEntity } from "@/lib/workflows/types";
import type { FieldOpt } from "./step-tree";
const m = vi.hoisted(() => ({ catalog: vi.fn() }));
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("@/lib/entity-fields.functions", () => ({ getEntityFieldCatalog: m.catalog }));
vi.mock("../extra-fields-editor", () => ({ FkPicker: () => null }));
vi.mock("../token-input", () => ({ TokenInput: () => null }));
vi.mock("@/components/iso-date-picker", () => ({ IsoDatePicker: () => null }));
vi.mock("@/components/ui/select", async () => {
  const { createElement, Fragment } = await import("react");
  const Group = ({ children }: { children: React.ReactNode }) =>
    createElement(Fragment, null, children);
  return {
    Select: ({
      value,
      onValueChange,
      children,
    }: {
      value: string;
      onValueChange: (value: string) => void;
      children: React.ReactNode;
    }) =>
      createElement(
        "select",
        {
          value,
          onChange: (event: React.ChangeEvent<HTMLSelectElement>) =>
            onValueChange(event.target.value),
        },
        children,
      ),
    SelectContent: Group,
    SelectGroup: Group,
    SelectLabel: () => null,
    SelectTrigger: () => null,
    SelectValue: () => null,
    SelectItem: ({ value, children }: { value: string; children: React.ReactNode }) =>
      createElement("option", { value }, children),
  };
});
import { useEntityFieldOptions } from "./use-entity-field-options";
import { ConditionListEditor } from "./conditions-editor";

let root: Root, host: HTMLDivElement, qc: QueryClient;
beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  m.catalog.mockResolvedValue({ fields: [{ name: "name", label: "Nome", type: "text" }] });
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(async () => {
  await act(async () => root.unmount());
  qc.clear();
  host.remove();
  vi.clearAllMocks();
});
function Probe({ entity }: { entity: WorkflowEntity }) {
  const fields = useEntityFieldOptions(entity);
  const [value, setValue] = useState<WorkflowCondition[]>([
    { field: "urgent", op: "eq", value: true },
  ]);
  return createElement(
    Fragment,
    null,
    createElement(ConditionListEditor, {
      entity,
      value,
      onChange: setValue,
      fields,
      defaultField: "urgent",
    }),
    createElement("output", { "aria-label": "Campos" }, JSON.stringify(fields)),
    createElement("output", { "aria-label": "Regra" }, JSON.stringify(value)),
  );
}
async function render(entity: WorkflowEntity) {
  await act(async () =>
    root.render(
      createElement(QueryClientProvider, { client: qc }, createElement(Probe, { entity })),
    ),
  );
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 25));
  });
}
function fields(): FieldOpt[] {
  return JSON.parse(host.querySelector('[aria-label="Campos"]')!.textContent!);
}
it("technical workflow fields expose only typed operational metadata without querying table columns", async () => {
  await render("deal_technical_scope_requests");
  expect(m.catalog).not.toHaveBeenCalled();
  const all = fields();
  expect(all.find((f) => f.name === "urgent")).toMatchObject({ type: "boolean" });
  expect(all.find((f) => f.name === "status")?.options?.map((option) => option.value)).toEqual([
    "requested",
    "working",
    "clarification",
    "ready",
    "cancelled",
  ]);
  for (const name of ["first_response_due_at", "delivery_due_at", "first_responded_at"])
    expect(all.find((f) => f.name === name)?.type).toBe("date");
  expect(all.every((field) => !field.ref)).toBe(true);
  for (const name of ["question", "response_text", "scope_snapshot", "total", "cost_hour"])
    expect(all.some((field) => field.name === name)).toBe(false);
});
it("technical workflow urgency edits keep literal boolean values in the actual condition editor", async () => {
  await render("deal_technical_scope_requests");
  const choice = Array.from(host.querySelectorAll("select")).find((select) =>
    Array.from(select.options).some((option) => option.textContent === "Sim"),
  )!;
  expect(choice).toBeDefined();
  for (const value of ["false", "true"]) {
    await act(async () => {
      choice.value = value;
      choice.dispatchEvent(new Event("change", { bubbles: true }));
    });
    const saved = JSON.parse(host.querySelector('[aria-label="Regra"]')!.textContent!);
    expect(saved).toEqual([{ field: "urgent", op: "eq", value: value === "true" }]);
  }
  expect(m.catalog).not.toHaveBeenCalled();
});
it("existing workflow entities retain their dynamic field catalogue", async () => {
  await render("deals");
  expect(m.catalog).toHaveBeenCalledWith({ data: { entity: "deals" } });
  expect(fields()).toEqual([{ name: "name", label: "Nome", type: "text" }]);
});
