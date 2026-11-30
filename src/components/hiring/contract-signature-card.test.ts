// @vitest-environment jsdom
import { act, createElement, type PropsWithChildren } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { SignatureContext } from "@/lib/hiring/signature.types";

const m = vi.hoisted(() => ({
  load: vi.fn(),
  suggestions: vi.fn(),
  prepare: vi.fn(),
  external: vi.fn(),
  revoke: vi.fn(),
  source: vi.fn(),
  origin: vi.fn(),
  pdf: vi.fn(),
  user: "owner",
  workspace: "wk",
  keys: new Set<string>(),
  loading: false,
  error: false,
  viewId: "owner-view",
  readOnly: false,
  mode: "",
}));
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("@/lib/auth", () => ({ useAuth: () => ({ user: { id: m.user } }) }));
vi.mock("@/lib/access-control/use-permissions", () => ({
  usePermissions: () => ({
    permissions: m.keys,
    workspaceId: m.workspace,
    isLoading: m.loading,
    isError: m.error,
    can: (key: string) => m.keys.has(key),
    canAny: (keys: string[]) => keys.some((key) => m.keys.has(key)),
  }),
}));
vi.mock("@/lib/view-as-client", () => ({
  readViewAs: () => ({ viewId: m.viewId, readOnly: m.readOnly, mode: m.mode }),
}));
vi.mock("@/lib/hiring/signature.functions", () => ({
  getContractSignature: m.load,
  prepareContractSignature: m.prepare,
  attestExternalSignature: m.external,
  revokeContractEvidence: m.revoke,
  selectCommercialContract: m.source,
  saveContractHiringOrigin: m.origin,
  getSignedContractEvidenceUrl: m.pdf,
}));
vi.mock("@/lib/contracts/signer-contacts.functions", () => ({
  getSuggestedContractSigners: m.suggestions,
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock("@/components/contracts/contract-handoffs", () => ({
  ContractHandoffs: () => createElement("div", null, "Encaminhamentos QA"),
}));
vi.mock("@/components/contracts/contract-forsign-panel", () => ({
  ContractForsignPanel: () => null,
}));
vi.mock("@/components/contracts/contract-signature-delivery", () => ({
  ContractSignatureDelivery: () => null,
}));
vi.mock("@/components/contracts/signature-attachments-summary", () => ({
  SignatureAttachmentsSummary: () => null,
}));
vi.mock("@/components/contracts/historical-signature-validation-dialog", () => ({
  HistoricalSignatureValidationDialog: () => null,
}));
vi.mock("@/components/ats/deal-picker", () => ({ DealPicker: () => null }));
vi.mock("@/components/contracts/contract-signers-editor", () => ({
  ContractSignersEditor: ({ value }: { value: { contact: { name: string } | null }[] }) =>
    createElement(
      "div",
      null,
      value.map((slot) => slot.contact?.name ?? "Sem contato").join(" | "),
    ),
}));
vi.mock("@/components/ui/dialog", () => ({
  Dialog: ({ children, open }: PropsWithChildren<{ open: boolean }>) =>
    open ? createElement("div", null, children) : null,
  DialogContent: ({ children }: PropsWithChildren) =>
    createElement("div", { role: "dialog" }, children),
  DialogHeader: ({ children }: PropsWithChildren) => createElement("header", null, children),
  DialogTitle: ({ children }: PropsWithChildren) => createElement("h2", null, children),
}));
import { ContractSignatureCard } from "./contract-signature-card";

const contractId = "10000000-0000-4000-8000-000000000001";
const viewKey = "techcontracts.signature_evidence.view.workspace";
const manageKey = "techcontracts.signature_evidence.manage.workspace";
let host: HTMLDivElement, root: Root, qc: QueryClient;
function fixture(): SignatureContext {
  return {
    hash: "a".repeat(64),
    reason: "Versão histórica exige conferência",
    journey_reason: "pending",
    hiring_origin: false,
    can_manage: true,
    commercial_source: false,
    is_purchase: true,
    deal_id: null,
    entity_id: null,
    entities: [],
    evidence: [
      {
        id: "evidence-qa",
        kind: "external",
        document_id: null,
        current_version: false,
        recorded_at: "2026-11-17T12:00:00Z",
        signed_on: "2026-11-16",
        reference: "Evidência reservada owner QA",
        note: "Conferência QA",
        revoked_at: null,
        revocation_reason: null,
      },
    ],
    attestations: [],
  };
}
beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(m, {
    user: "owner",
    workspace: "wk",
    loading: false,
    error: false,
    viewId: "owner-view",
    readOnly: false,
    mode: "",
  });
  m.keys = new Set([viewKey, manageKey, "techcontracts.esign.create.workspace"]);
  m.load.mockResolvedValue(fixture());
  m.suggestions.mockResolvedValue({
    isPurchase: true,
    contratante: {
      partyKind: "company",
      partyName: "Entidade QA",
      cpf: null,
      contact: {
        id: "contact-qa",
        name: "Representante reservado owner QA",
        email: "qa@example.invalid",
      },
    },
    contratado: { partyKind: "company", partyName: "Prestadora QA", cpf: null, contact: null },
  });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});
afterEach(async () => {
  await act(async () => root.unmount());
  qc.clear();
  host.remove();
  vi.restoreAllMocks();
});
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
async function render(legacy: "none" | "regularized" = "none") {
  await act(async () => {
    root.render(
      createElement(
        QueryClientProvider,
        { client: qc },
        createElement(ContractSignatureCard, {
          contractId,
          revisionKey: "same-revision",
          legacy,
        }),
      ),
    );
    await settle();
  });
  await act(settle);
}
async function click(label: string) {
  const node = [...host.querySelectorAll<HTMLButtonElement>("button")].find(
    (button) => button.textContent?.trim() === label,
  );
  expect(node).toBeDefined();
  await act(async () => {
    node!.click();
    await settle();
  });
}

it("loads no signature or handoff data without the view permission", async () => {
  m.keys = new Set([manageKey]);
  await render();
  expect(host.textContent).toContain("Sem acesso às assinaturas");
  expect(host.textContent).not.toContain("Encaminhamentos QA");
  expect(m.load).not.toHaveBeenCalled();
  expect(m.suggestions).not.toHaveBeenCalled();
});
it("does not reuse the owner's evidence or signer suggestions after switching actors on the same contract", async () => {
  await render();
  await click("Preparar assinatura no TechERP");
  expect(host.textContent).toContain("Representante reservado owner QA");
  let reject!: (reason: Error) => void;
  m.load.mockReturnValue(
    new Promise((_, fail) => {
      reject = fail;
    }),
  );
  m.user = "restricted";
  m.viewId = "restricted-view";
  await render();
  expect(host.textContent).toContain("Carregando evidências");
  expect(host.textContent).not.toContain("Evidência reservada owner QA");
  expect(host.textContent).not.toContain("Representante reservado owner QA");
  expect(host.querySelector('[role="dialog"]')).toBeNull();
  await act(async () => {
    reject(Error("Sem acesso ao contrato QA"));
    await settle();
  });
  expect(host.textContent).toContain("Sem acesso ao contrato QA");
  expect(m.load).toHaveBeenCalledTimes(2);
  expect(m.prepare).not.toHaveBeenCalled();
});
it("drops cached evidence when the active workspace changes", async () => {
  await render();
  expect(host.textContent).toContain("Evidência reservada owner QA");
  m.workspace = "other-workspace";
  m.load.mockReturnValue(new Promise(() => {}));
  await render();
  expect(host.textContent).not.toContain("Evidência reservada owner QA");
  expect(host.textContent).not.toContain("Encaminhamentos QA");
  expect(m.load).toHaveBeenCalledTimes(2);
});
it.each(["revoked", "loading", "error"])(
  "hides existing signature data while permission state is %s",
  async (state) => {
    await render();
    if (state === "revoked") m.keys = new Set();
    if (state === "loading") m.loading = true;
    if (state === "error") m.error = true;
    await render();
    expect(host.textContent).toContain("Sem acesso às assinaturas");
    expect(host.textContent).not.toContain("Evidência reservada owner QA");
    expect(host.textContent).not.toContain("Encaminhamentos QA");
    expect(m.load).toHaveBeenCalledTimes(1);
  },
);
it("hides stale evidence and handoffs during refetch and keeps them hidden after rejection", async () => {
  await render();
  let reject!: (reason: Error) => void;
  m.load.mockReturnValue(
    new Promise((_, fail) => {
      reject = fail;
    }),
  );
  await act(async () => {
    void qc.invalidateQueries({ queryKey: ["contract-signature", contractId] });
    await settle();
  });
  expect(host.textContent).toContain("Carregando evidências");
  expect(host.textContent).not.toContain("Evidência reservada owner QA");
  expect(host.textContent).not.toContain("Encaminhamentos QA");
  await act(async () => {
    reject(Error("Permissão do registro revogada"));
    await settle();
  });
  expect(host.textContent).toContain("Permissão do registro revogada");
  expect(host.textContent).not.toContain("Evidência reservada owner QA");
});
it("closes an actionable form and blocks signer suggestions in a read-only role view", async () => {
  await render();
  await click("Preparar assinatura no TechERP");
  expect(host.textContent).toContain("Representante reservado owner QA");
  m.readOnly = true;
  m.mode = "role";
  m.viewId = "read-only-view";
  await render();
  expect(host.querySelector('[role="dialog"]')).toBeNull();
  expect(host.textContent).not.toContain("Preparar assinatura no TechERP");
  expect(host.textContent).not.toContain("Representante reservado owner QA");
  expect(m.suggestions).toHaveBeenCalledTimes(1);
  expect(m.prepare).not.toHaveBeenCalled();
});
it("does not open a pending PDF response after the authorized form was unmounted", async () => {
  const open = vi.spyOn(window, "open").mockReturnValue(null);
  let resolve!: (value: string) => void;
  m.pdf.mockReturnValue(
    new Promise((done) => {
      resolve = done;
    }),
  );
  await render();
  await click("Ver PDF");
  m.user = "restricted";
  m.keys = new Set();
  await render();
  await act(async () => {
    resolve("https://example.invalid/private-qa.pdf");
    await settle();
  });
  expect(open).not.toHaveBeenCalled();
  expect(host.textContent).not.toContain("Evidência reservada owner QA");
});
it("preserves legacy blocking and the superseded attestation status", async () => {
  await render("regularized");
  expect(m.load).not.toHaveBeenCalled();
  expect(host.textContent).not.toContain("Preparar assinatura no TechERP");
  const value = fixture();
  value.attestations = [
    {
      id: "attestation-qa",
      evidence_id: "evidence-qa",
      signed_fingerprint: "b".repeat(64),
      current_fingerprint: value.hash,
      matches_current: true,
      effective: false,
      superseded: true,
      decision: "attested",
      justification: "Conferência anterior superada",
      attested_by: "reviewer-qa",
      attested_by_name: "Revisor QA",
      attested_at: "2026-11-18T12:00:00Z",
      revoked_at: null,
    },
  ];
  m.load.mockResolvedValue(value);
  await render();
  expect(host.textContent).toContain("Atestação histórica superada por conferência posterior");
  expect(host.textContent).not.toContain("Atestação histórica válida para a versão atual");
});
