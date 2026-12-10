import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { useWorkCapabilities } from "@/lib/access-control/use-work-capabilities";
import {
  getProjectPartyLabels,
  searchProjectParties,
  updateProjectParties,
} from "@/lib/projects/party-links.functions";
import { linkDeliveryProject } from "@/lib/projects/deal-delivery.functions";
import { useReferenceIdentity } from "./project-reference-picker";
import { useDebouncedValue } from "@/lib/use-debounced-value";
import { SearchCreateField } from "@/components/ui/search-create-field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";

type Project = {
  id: string;
  role: string;
  company_id: string | null;
  client_contact_id: string | null;
};

function PartyPicker({
  projectId,
  kind,
  companyId,
  value,
  onChange,
  disabled,
}: {
  projectId: string;
  kind: "company" | "contact" | "deal";
  companyId: string | null;
  value: string | null;
  onChange: (id: string | null) => void;
  disabled: boolean;
}) {
  const { identity, ready, p } = useReferenceIdentity();
  const [text, setText] = useState("");
  const term = useDebouncedValue(text, 300),
    search = useServerFn(searchProjectParties);
  const table = kind === "company" ? "companies" : kind === "contact" ? "contacts" : "deals";
  const label =
    kind === "company"
      ? "Empresa da origem"
      : kind === "contact"
        ? "Contato da empresa"
        : "Negócio do cliente";
  const canRead = p.canAny(["own", "team", "workspace"].map((s) => `techsales.${table}.view.${s}`));
  const enabled = ready && !disabled && canRead && (kind === "company" || !!companyId);
  const q = useQuery({
    queryKey: ["project-party-options", identity, projectId, kind, companyId, value, term],
    queryFn: () => search({ data: { projectId, kind, companyId, selected: value, search: term } }),
    enabled: enabled && (!!value || term.trim().length >= 2),
    retry: false,
  });
  return (
    <div className="space-y-1.5">
      <Label>{label}</Label>
      <SearchCreateField
        label={label}
        text={
          value
            ? (q.data?.find((r) => r.id === value)?.label ??
              (q.isFetching ? "Carregando vínculo…" : "Vínculo indisponível"))
            : text
        }
        selectedId={value}
        options={value ? [] : (q.data ?? [])}
        loading={q.isFetching}
        searched={q.isSuccess}
        disabled={!enabled}
        error={q.isError ? "Não foi possível consultar os vínculos autorizados." : null}
        onRetry={() => void q.refetch()}
        onTextChange={(v) => {
          setText(v);
          onChange(null);
        }}
        onPick={(r) => {
          setText(r.label);
          onChange(r.id);
        }}
        onClear={() => {
          setText("");
          onChange(null);
        }}
      />
      {!canRead && (
        <p className="text-xs text-muted-foreground">Sem permissão de leitura desta entidade.</p>
      )}
    </div>
  );
}

function PartyLabels({ projectId }: { projectId: string }) {
  const { identity, p, user } = useReferenceIdentity(),
    read = useServerFn(getProjectPartyLabels);
  const q = useQuery({
    queryKey: ["project-party-labels", identity, projectId],
    queryFn: () => read({ data: { projectId } }),
    enabled: !!user?.id && !!p.workspaceId && !p.isLoading && !p.isError,
    retry: false,
  });
  return (
    <div className="grid gap-2 text-sm sm:grid-cols-2" aria-label="Empresa e contato vinculados">
      {q.isError ? (
        <p role="alert">Não foi possível consultar os vínculos autorizados.</p>
      ) : (
        <>
          <p>
            <span className="text-muted-foreground">Empresa: </span>
            {q.data?.company ?? "Carregando…"}
          </p>
          <p>
            <span className="text-muted-foreground">Contato: </span>
            {q.data?.contact ?? "Carregando…"}
          </p>
        </>
      )}
    </div>
  );
}

export function ProjectPartyLinks({ project }: { project: Project }) {
  const { identity, ready } = useReferenceIdentity();
  const access = useWorkCapabilities("techprojects.projects", [project.id]);
  if (!ready || !access.for(project.id).can_update)
    return <PartyLabels key={`${identity}:${project.id}`} projectId={project.id} />;
  return (
    <PartyLinks
      key={`${identity}:${project.id}:${project.company_id}:${project.client_contact_id}`}
      project={project}
    />
  );
}

function PartyLinks({ project }: { project: Project }) {
  const [mode, setMode] = useState<"parties" | "deal" | null>(null);
  const [companyId, setCompany] = useState(project.company_id),
    [contactId, setContact] = useState(project.client_contact_id);
  const [dealId, setDeal] = useState<string | null>(null),
    [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const save = useServerFn(updateProjectParties),
    link = useServerFn(linkDeliveryProject),
    qc = useQueryClient();
  const close = () => {
    if (!busy) {
      setMode(null);
      setCompany(project.company_id);
      setContact(project.client_contact_id);
      setDeal(null);
      setReason("");
      setError("");
    }
  };
  return (
    <div className="rounded-lg border bg-card p-4 space-y-3">
      <PartyLabels projectId={project.id} />
      <p className="text-sm font-medium">
        Vínculos da origem —{" "}
        {project.role === "provider" ? "Cliente / venda" : "Prestadora / compra"}
      </p>
      <p className="text-xs text-muted-foreground">
        Compras de prestadoras para uma entrega do cliente permanecem separadas em Rateio de
        compras. Esta ação não copia valores, horas ou prazos entre as partes.
      </p>
      <div className="flex gap-2">
        <Button variant="outline" size="sm" onClick={() => setMode("parties")}>
          Empresa e contato
        </Button>
        {project.role === "provider" && (
          <Button
            variant="outline"
            size="sm"
            disabled={!project.company_id}
            onClick={() => setMode("deal")}
          >
            Vincular negócio
          </Button>
        )}
      </div>
      <Dialog
        open={!!mode}
        onOpenChange={(open) => {
          if (!open) close();
        }}
      >
        <DialogContent
          onEscapeKeyDown={(e) => {
            if (
              e.target instanceof Element &&
              e.target.closest('[role="dialog"]')?.querySelector('[aria-expanded="true"]')
            )
              e.preventDefault();
          }}
        >
          <DialogHeader>
            <DialogTitle>
              {mode === "parties" ? "Vincular empresa e contato" : "Vincular negócio existente"}
            </DialogTitle>
          </DialogHeader>
          {mode === "parties" ? (
            <>
              <PartyPicker
                kind="company"
                projectId={project.id}
                companyId={null}
                value={companyId}
                onChange={(v) => {
                  setCompany(v);
                  setContact(null);
                }}
                disabled={busy}
              />
              <PartyPicker
                key={companyId}
                kind="contact"
                projectId={project.id}
                companyId={companyId}
                value={contactId}
                onChange={setContact}
                disabled={busy}
              />
              <p className="text-xs text-muted-foreground">
                A seleção acima será aplicada somente após confirmar. A empresa deve permanecer
                compatível com o contrato e os negócios já associados.
              </p>
            </>
          ) : (
            <PartyPicker
              kind="deal"
              projectId={project.id}
              companyId={project.company_id}
              value={dealId}
              onChange={setDeal}
              disabled={busy}
            />
          )}
          <Label htmlFor="project-link-reason">Motivo da vinculação</Label>
          <Input
            id="project-link-reason"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            maxLength={1000}
            disabled={busy}
          />
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button variant="ghost" onClick={close} disabled={busy}>
              Cancelar
            </Button>
            <Button
              disabled={
                busy ||
                reason.trim().length < 5 ||
                (mode === "deal"
                  ? !dealId
                  : companyId === project.company_id && contactId === project.client_contact_id)
              }
              onClick={async () => {
                setBusy(true);
                setError("");
                try {
                  if (mode === "deal" && dealId)
                    await link({
                      data: { dealId, projectId: project.id, group: "default", note: reason },
                    });
                  else
                    await save({
                      data: {
                        projectId: project.id,
                        companyId,
                        contactId,
                        expectedCompanyId: project.company_id,
                        expectedContactId: project.client_contact_id,
                        reason,
                      },
                    });
                  await Promise.all([
                    qc.invalidateQueries({ queryKey: ["project", project.id] }),
                    qc.invalidateQueries({ queryKey: ["project-party-labels"] }),
                    qc.invalidateQueries({ queryKey: ["project-delivery-origin", project.id] }),
                    qc.invalidateQueries({ queryKey: ["deal-delivery"] }),
                  ]);
                  toast.success(
                    "Vínculo registrado. Documentos e lançamentos financeiros preservados.",
                  );
                  setMode(null);
                } catch (e) {
                  setError((e as Error).message);
                } finally {
                  setBusy(false);
                }
              }}
            >
              {busy ? "Salvando…" : "Confirmar vínculo"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
