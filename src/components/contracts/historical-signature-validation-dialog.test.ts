// @vitest-environment jsdom
import { act, createElement, type PropsWithChildren } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  HISTORICAL_ATTEST_PERMISSION,
  type HistoricalEvidenceDiagnostic,
} from "@/lib/contracts/signature-attestation";

const m = vi.hoisted(() => ({
  get: vi.fn(),
  attest: vi.fn(),
  pdf: vi.fn(),
  success: vi.fn(),
  close: vi.fn(),
  user: "owner",
  workspace: "wk",
  keys: new Set<string>(),
  loading: false,
  error: false,
  readOnly: false,
  mode: "",
  viewId: "owner-view",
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
  }),
}));
vi.mock("@/lib/view-as-client", () => ({
  readViewAs: () => ({ readOnly: m.readOnly, mode: m.mode, viewId: m.viewId }),
}));
vi.mock("@/lib/contracts/signature-attestation.functions", () => ({
  getHistoricalEvidenceDiagnostic: m.get,
  attestHistoricalEvidence: m.attest,
}));
vi.mock("@/lib/hiring/signature.functions", () => ({
  getSignedContractEvidenceUrl: m.pdf,
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: m.success } }));
vi.mock("@/components/techhire/ui", () => ({
  CardSkeleton: () => createElement("div", { role: "status" }, "Carregando diagnóstico"),
}));
vi.mock("@/components/ui/dialog", () => ({
  Dialog: ({ children, open }: PropsWithChildren<{ open: boolean }>) =>
    open ? createElement("div", null, children) : null,
  DialogContent: ({ children }: PropsWithChildren) =>
    createElement("div", { role: "dialog" }, children),
  DialogHeader: ({ children }: PropsWithChildren) => createElement("header", null, children),
  DialogTitle: ({ children }: PropsWithChildren) => createElement("h2", null, children),
}));
vi.mock("@/components/ui/checkbox", () => ({
  Checkbox: ({
    checked,
    disabled,
    onCheckedChange,
  }: {
    checked: boolean;
    disabled?: boolean;
    onCheckedChange: (checked: boolean) => void;
  }) =>
    createElement("input", {
      type: "checkbox",
      checked,
      disabled,
      onChange: (event: { target: { checked: boolean } }) => onCheckedChange(event.target.checked),
    }),
}));

import { HistoricalSignatureValidationDialog } from "./historical-signature-validation-dialog";

const contractId = "10000000-0000-4000-8000-000000000001";
const evidenceId = "10000000-0000-4000-8000-000000000002";
const viewKey = "techcontracts.signature_evidence.view.workspace";
const originalFingerprint = "a".repeat(64);
const updatedFingerprint = "b".repeat(64);
let host: HTMLDivElement, root: Root, qc: QueryClient;

function fixture(): HistoricalEvidenceDiagnostic {
  return {
    contract_id: contractId,
    caller_user_id: m.user,
    current_fingerprint: originalFingerprint,
    journey_reason: "historical_evidence_requires_review",
    can_attest: true,
    hiring_origin: false,
    has_service_anchor: true,
    comparison: {
      available: true,
      contract_fields_available: true,
      parties_available: true,
      services_available: true,
      drafts_available: true,
      events_available: true,
    },
    contract_summary: {
      number: "QA-1",
      title: "Contrato reservado da compra QA",
      role: "client",
      document_kind: "main",
      status: "awaiting_signature",
      starts_at: "2026-11-17",
      ends_at: "2026-12-15",
      total_value: 1700,
      deal_id: null,
      counterparty_name: "Prestadora reservada QA",
      counterparty_cnpj: null,
      issuer_name: "Entidade WK QA",
      issuer_cnpj: null,
      services: [],
    },
    candidates: [
      {
        evidence_id: evidenceId,
        signed_fingerprint: "c".repeat(64),
        file_hash: "d".repeat(64),
        signed_on: "2026-11-16",
        recorded_at: "2026-11-17T12:00:00Z",
        reference: "PDF histórico reservado QA",
        note: "Conferência de teste",
        storage_verified: true,
        caller_is_signer: false,
        forsign_operation_id: null,
        forsign_completed_at: null,
        signers: [{ name: "Signatário reservado QA", role: "CONTRATADA" }],
        subsequent_services: [],
        subsequent_drafts: [],
        subsequent_events: [],
        attestations: [],
      },
    ],
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(m, {
    user: "owner",
    workspace: "wk",
    loading: false,
    error: false,
    readOnly: false,
    mode: "",
    viewId: "owner-view",
  });
  m.keys = new Set([viewKey, HISTORICAL_ATTEST_PERMISSION]);
  m.get.mockResolvedValue(fixture());
  m.attest.mockResolvedValue({
    decision: "attested",
    approvalStatus: "completed",
    attestationMode: "independent",
  });
  m.pdf.mockResolvedValue("https://example.invalid/qa-signed.pdf");
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});
afterEach(async () => {
  await act(async () => root.unmount());
  qc.clear();
  host.remove();
});
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
async function render(open = true) {
  await act(async () => {
    root.render(
      createElement(
        QueryClientProvider,
        { client: qc },
        createElement(HistoricalSignatureValidationDialog, {
          open,
          onOpenChange: m.close,
          contractId,
          evidenceId,
        }),
      ),
    );
    await settle();
  });
  await act(settle);
}
function button(label: string): HTMLButtonElement {
  const result = [...host.querySelectorAll<HTMLButtonElement>("button")].find(
    (node) => node.textContent?.trim() === label,
  );
  expect(result).toBeDefined();
  return result!;
}
async function click(node: HTMLElement) {
  await act(async () => {
    node.click();
    await settle();
  });
}
async function completeReview() {
  for (const checkbox of host.querySelectorAll<HTMLInputElement>('input[type="checkbox"]'))
    await click(checkbox);
  const textarea = host.querySelector<HTMLTextAreaElement>("#historical-attest-justification")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(
      textarea,
      "Conferi o PDF e todos os termos desta versão de teste.",
    );
    textarea.dispatchEvent(new Event("input", { bubbles: true }));
    await settle();
  });
}

it("does not reuse the owner's diagnostic for another restricted actor on the same contract", async () => {
  await render();
  expect(host.textContent).toContain("Signatário reservado QA");
  let reject!: (reason: Error) => void;
  m.get.mockReturnValue(
    new Promise((_, fail) => {
      reject = fail;
    }),
  );
  m.user = "restricted-actor";
  m.viewId = "restricted-view";
  await render();
  expect(m.get).toHaveBeenCalledTimes(2);
  expect(host.textContent).toContain("Carregando diagnóstico");
  expect(host.textContent).not.toContain("Prestadora reservada QA");
  expect(host.textContent).not.toContain("Signatário reservado QA");
  await act(async () => {
    reject(Error("Acesso ao registro negado"));
    await settle();
  });
  expect(host.textContent).toContain("Não foi possível carregar o diagnóstico");
  expect(host.textContent).not.toContain("Contrato reservado da compra QA");
  expect(m.attest).not.toHaveBeenCalled();
  expect(m.pdf).not.toHaveBeenCalled();
});

it("hides an already loaded diagnostic immediately when its view permission is removed", async () => {
  await render();
  expect(host.textContent).toContain("PDF histórico reservado QA");
  m.keys = new Set();
  await render();
  expect(host.textContent).toContain("Sem acesso à conferência");
  expect(host.textContent).not.toContain("PDF histórico reservado QA");
  expect(host.querySelector('input[type="checkbox"]')).toBeNull();
  expect(m.get).toHaveBeenCalledTimes(1);
});

it("never opens the PDF or enables attestation when the full comparison is unavailable", async () => {
  const diagnostic = fixture();
  diagnostic.comparison = {
    available: false,
    contract_fields_available: false,
    parties_available: false,
    services_available: false,
    drafts_available: false,
    events_available: false,
  };
  m.get.mockResolvedValue(diagnostic);
  await render();
  const pdf = button("Abrir PDF assinado original");
  expect(pdf.disabled).toBe(true);
  await click(pdf);
  expect(host.textContent).toContain("A comparação integral não está disponível neste acesso");
  expect(host.querySelector('input[type="checkbox"]')).toBeNull();
  expect(host.textContent).not.toContain("Confirmar atestação histórica");
  expect(m.pdf).not.toHaveBeenCalled();
  expect(m.attest).not.toHaveBeenCalled();
});

it("does not open a PDF response from a previous actor after the session identity changes", async () => {
  let resolve!: (url: string) => void;
  const open = vi.spyOn(window, "open").mockReturnValue(null);
  try {
    m.pdf.mockReturnValue(
      new Promise<string>((done) => {
        resolve = done;
      }),
    );
    await render();
    await click(button("Abrir PDF assinado original"));
    expect(m.pdf).toHaveBeenCalledTimes(1);
    m.user = "restricted-actor";
    m.keys = new Set();
    await render();
    await act(async () => {
      resolve("https://example.invalid/previous-actor.pdf");
      await settle();
    });
    expect(open).not.toHaveBeenCalled();
    expect(host.textContent).toContain("Sem acesso à conferência");
  } finally {
    open.mockRestore();
  }
});

it("explains the unavailable historical PF path without suggesting a broader permission grant", async () => {
  const diagnostic = fixture();
  diagnostic.contract_summary.counterparty_document_kind = "CPF";
  diagnostic.comparison.available = false;
  diagnostic.comparison.parties_available = false;
  diagnostic.can_attest = false;
  m.get.mockResolvedValue(diagnostic);
  await render();
  expect(host.textContent).toContain("contratos com pessoa física ainda não está disponível");
  expect(host.textContent).not.toContain("solicite a permissão");
  expect(button("Abrir PDF assinado original").disabled).toBe(true);
  expect(host.querySelector('input[type="checkbox"]')).toBeNull();
  expect(m.pdf).not.toHaveBeenCalled();
  expect(m.attest).not.toHaveBeenCalled();
});

it("hides stale data during refetch and requires a new review if the fingerprint changes after checking", async () => {
  await render();
  await completeReview();
  expect(button("Confirmar atestação histórica").disabled).toBe(false);
  let resolve!: (value: HistoricalEvidenceDiagnostic) => void;
  m.get.mockReturnValue(
    new Promise((done) => {
      resolve = done;
    }),
  );
  await act(async () => {
    void qc.invalidateQueries({ queryKey: ["historical-evidence-diagnostic", contractId] });
    await settle();
  });
  expect(host.textContent).toContain("Carregando diagnóstico");
  expect(host.textContent).not.toContain("Signatário reservado QA");
  expect(host.textContent).not.toContain("Confirmar atestação histórica");
  const changed = { ...fixture(), current_fingerprint: updatedFingerprint };
  await act(async () => {
    resolve(changed);
    await settle();
  });
  expect(host.textContent).toContain("O contrato mudou durante a conferência");
  expect(host.textContent).not.toContain("Confirmar atestação histórica");
  expect(m.attest).not.toHaveBeenCalled();

  await render(false);
  m.get.mockResolvedValue(changed);
  await render(true);
  expect(host.textContent).not.toContain("O contrato mudou durante a conferência");
  expect(
    [...host.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')].every(
      (checkbox) => !checkbox.checked,
    ),
  ).toBe(true);
  expect(host.querySelector<HTMLTextAreaElement>("textarea")?.value).toBe("");
  expect(button("Confirmar atestação histórica").disabled).toBe(true);
});

it("sends only the fingerprint reviewed by this actor with the completed checklist", async () => {
  await render();
  await completeReview();
  await click(button("Confirmar atestação histórica"));
  expect(m.attest).toHaveBeenCalledTimes(1);
  expect(m.attest.mock.calls[0][0].data).toMatchObject({
    contractId,
    evidenceId,
    expectedCurrentFingerprint: originalFingerprint,
    decision: "attested",
    confirmed: true,
    checklist: {
      pdf_reviewed: true,
      parties_match: true,
      values_and_payment_match: true,
      term_and_scope_match: true,
      no_material_changes: true,
    },
  });
  expect(m.close).toHaveBeenCalledWith(false);
});

it("resets the review when switching to a read-only view instead of retaining an actionable form", async () => {
  await render();
  await completeReview();
  expect(button("Confirmar atestação histórica").disabled).toBe(false);
  m.readOnly = true;
  m.mode = "role";
  m.viewId = "read-only-role";
  await render();
  expect(host.textContent).toContain("Modo de visualização somente leitura");
  expect(host.querySelector('input[type="checkbox"]')).toBeNull();
  expect(m.attest).not.toHaveBeenCalled();
});

it("labels a purchase counterparty as Prestadora and never presents a superseded attestation as valid", async () => {
  const diagnostic = fixture();
  const common = {
    signed_fingerprint: "c".repeat(64),
    current_fingerprint: originalFingerprint,
    matches_current: true,
    effective: false,
    attested_by: "reviewer-qa",
    attested_by_name: "Revisor QA",
    attested_at: "2026-11-18T12:00:00Z",
    revoked_at: null,
  };
  diagnostic.candidates[0].attestations = [
    {
      ...common,
      id: "old-qa",
      decision: "attested",
      superseded: true,
      justification: "Conferência histórica agora superada",
    },
    {
      ...common,
      id: "latest-qa",
      decision: "divergent",
      superseded: false,
      justification: "Última conferência identificou divergência material",
    },
  ];
  m.get.mockResolvedValue(diagnostic);
  await render();
  expect(host.textContent).toContain("Prestadora: Prestadora reservada QA");
  expect(host.textContent).not.toContain("Cliente:");
  expect(host.textContent).toContain("Atestação histórica superada por conferência posterior");
  expect(host.textContent).toContain("Divergência material registrada");
  expect(host.textContent).not.toContain("Atestação histórica válida para a versão atual");
  expect(m.attest).not.toHaveBeenCalled();
});

function pendingJointDiagnostic(firstActor = "first-reviewer-qa"): HistoricalEvidenceDiagnostic {
  const diagnostic = fixture();
  diagnostic.candidates[0].caller_is_signer = true;
  diagnostic.candidates[0].attestations = [
    {
      id: "pending-qa",
      signed_fingerprint: "c".repeat(64),
      current_fingerprint: originalFingerprint,
      matches_current: true,
      effective: false,
      superseded: false,
      decision: "attested",
      attestation_mode: "joint_signers",
      approval_status: "pending_second_approval",
      first_actor_is_signer: true,
      attested_by: firstActor,
      attested_by_name: "Primeiro revisor QA",
      attested_at: "2026-11-18T12:00:00Z",
      justification: "Primeira conferência independente dos termos do PDF",
      revoked_at: null,
    },
  ];
  return diagnostic;
}

it("lets an authorized signer explicitly submit only the first joint approval and reports the pending second step", async () => {
  const diagnostic = fixture();
  diagnostic.candidates[0].caller_is_signer = true;
  m.get.mockResolvedValue(diagnostic);
  m.attest.mockResolvedValue({
    decision: "attested",
    approvalStatus: "pending_second_approval",
    attestationMode: "joint_signers",
  });
  await render();
  expect(host.textContent).toContain("segregação reduzida");
  expect(button("Confirmar 1ª aprovação").disabled).toBe(true);
  expect(m.attest).not.toHaveBeenCalled();
  await completeReview();
  await click(button("Confirmar 1ª aprovação"));
  expect(m.attest.mock.calls[0][0].data).toMatchObject({
    decision: "attested",
    expectedCurrentFingerprint: originalFingerprint,
    confirmed: true,
  });
  expect(m.success).toHaveBeenCalledWith(
    "1ª aprovação registrada. Aguardando 2ª aprovação de outro signatário ou revisor autorizado.",
  );
});

it("allows a different authorized actor to review and complete the second approval without calling the first step complete", async () => {
  m.get.mockResolvedValue(pendingJointDiagnostic());
  m.attest.mockResolvedValue({
    decision: "attested",
    approvalStatus: "completed",
    attestationMode: "joint_signers",
  });
  await render();
  expect(host.textContent).toContain("1º aprovador: Primeiro revisor QA");
  expect(host.textContent).toContain("Aguardando 2ª aprovação");
  expect(host.textContent).not.toContain("Atestação histórica válida para a versão atual");
  expect(button("Confirmar 2ª aprovação").disabled).toBe(true);
  await completeReview();
  await click(button("Confirmar 2ª aprovação"));
  expect(m.attest).toHaveBeenCalledTimes(1);
  expect(m.attest.mock.calls[0][0].data).toMatchObject({
    decision: "attested",
    expectedCurrentFingerprint: originalFingerprint,
  });
  expect(m.success).toHaveBeenCalledWith("Atestação histórica concluída para a versão atual.");
});

it("blocks the first actor from approving twice but preserves their explicit material-divergence decision", async () => {
  m.get.mockResolvedValue(pendingJointDiagnostic(m.user));
  m.attest.mockResolvedValue({
    decision: "divergent",
    approvalStatus: "completed",
    attestationMode: "independent",
  });
  await render();
  expect(host.textContent).toContain("Você já registrou a 1ª aprovação");
  expect(button("Concluir 2ª aprovação da equivalência").disabled).toBe(true);
  expect(m.attest).not.toHaveBeenCalled();
  await click(button("Registrar divergência (exigir nova assinatura)"));
  await completeReview();
  await click(button("Registrar divergência material"));
  expect(m.attest).toHaveBeenCalledTimes(1);
  expect(m.attest.mock.calls[0][0].data).toMatchObject({ decision: "divergent", confirmed: true });
});

it("does not claim completed approval when the post-save status is unavailable", async () => {
  m.attest.mockResolvedValue({ decision: "attested", approvalStatus: null, attestationMode: null });
  await render();
  await completeReview();
  await click(button("Confirmar atestação histórica"));
  expect(m.success).toHaveBeenCalledWith(
    "Conferência registrada. Recarregue o histórico para confirmar seu estado atual.",
  );
  expect(m.success).not.toHaveBeenCalledWith("Atestação histórica concluída para a versão atual.");
});
