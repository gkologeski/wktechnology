import { useEffect, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useAuth } from "@/lib/auth";
import { usePermissions } from "@/lib/access-control/use-permissions";
import { readViewAs } from "@/lib/view-as-client";
import { useDebouncedValue } from "@/lib/use-debounced-value";
import { searchCompanies } from "@/lib/workflow-refs.functions";
import { updateFinancialEntry } from "@/lib/finance.functions";
import { SearchCreateField } from "@/components/ui/search-create-field";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";

/** Explicit canonical Finance edit, performed before the separate private association. */
export function FinancialEntryCompanyEditor({
  entryId,
  currentCompanyId,
  currentCompanyLabel,
  disabled,
  locked,
  open,
  onOpenChange,
}: {
  entryId: string;
  currentCompanyId: string | null;
  currentCompanyLabel?: string | null;
  disabled: boolean;
  locked: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { user } = useAuth();
  const p = usePermissions();
  const viewAs = readViewAs();
  const qc = useQueryClient();
  const search = useServerFn(searchCompanies),
    update = useServerFn(updateFinancialEntry);
  const [text, setText] = useState("");
  const [selected, setSelected] = useState<{ id: string; name: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [openingIdentity] = useState(() => ({
    actor: user?.id,
    workspace: p.workspaceId,
    entryId,
  }));
  const term = useDebouncedValue(text, 300).trim();
  const allowed =
    !!user?.id &&
    !!p.workspaceId &&
    !p.isLoading &&
    !p.isError &&
    !disabled &&
    !locked &&
    !viewAs?.readOnly &&
    viewAs?.mode !== "role" &&
    openingIdentity.actor === user.id &&
    openingIdentity.workspace === p.workspaceId &&
    openingIdentity.entryId === entryId &&
    ["view", "update"].every((action) =>
      p.canAny(
        ["own", "team", "workspace"].map((scope) => `techfinance.entries.${action}.${scope}`),
      ),
    ) &&
    p.canAny(["own", "team", "workspace"].map((scope) => `techsales.companies.view.${scope}`));
  const contextKey = `${user?.id}:${p.workspaceId}:${entryId}:${currentCompanyId}:${Array.from(
    p.permissions ?? [],
  )
    .sort()
    .join("|")}:${allowed}`;
  const currentContext = useRef(contextKey);
  currentContext.current = contextKey;
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const query = useQuery({
    queryKey: ["entry-company-picker", contextKey, term],
    queryFn: () => search({ data: { q: term } }),
    enabled: allowed && open && !selected && term.length >= 2,
    retry: false,
    staleTime: 0,
  });
  const debouncing = term !== text.trim();
  const options = allowed && !query.isError && !debouncing ? (query.data ?? []) : [];
  function close() {
    setText("");
    setSelected(null);
    onOpenChange(false);
  }
  async function save() {
    if (!allowed || !selected || selected.id === currentCompanyId || busy) return;
    const expected = contextKey;
    setBusy(true);
    try {
      const result = await update({
        data: { id: entryId, patch: { counterparty_company_id: selected.id } },
      });
      if (!mounted.current || currentContext.current !== expected) return;
      if (
        result.id !== entryId ||
        result.workspace_id !== p.workspaceId ||
        result.counterparty_company_id !== selected.id
      )
        throw new Error("Não foi possível confirmar a empresa neste lançamento e workspace.");
      toast.success("Empresa do lançamento identificada. Nenhum valor ou pagamento foi alterado.");
      close();
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["finance-entry"] }),
        qc.invalidateQueries({ queryKey: ["finance-entries"] }),
        qc.invalidateQueries({ queryKey: ["financial-contract-reconciliation"] }),
        qc.invalidateQueries({ queryKey: ["finance-capabilities"] }),
      ]);
    } catch (error) {
      if (mounted.current && currentContext.current === expected)
        toast.error(
          error instanceof Error
            ? error.message
            : "Não foi possível identificar a empresa do lançamento.",
        );
    } finally {
      if (mounted.current) setBusy(false);
    }
  }
  return (
    <section
      className="space-y-2 rounded-md bg-muted/40 p-3"
      aria-label="Identificar empresa do lançamento"
    >
      <p className="text-sm font-medium">Empresa contraparte do lançamento</p>
      <p className="text-sm text-muted-foreground">
        {currentCompanyId
          ? currentCompanyLabel?.trim() || "Empresa identificada; nome não disponível neste acesso."
          : "Ainda não identificada."}
      </p>
      {!open ? (
        allowed && (
          <Button size="sm" variant="outline" onClick={() => onOpenChange(true)}>
            {currentCompanyId
              ? "Alterar empresa do lançamento"
              : "Identificar empresa do lançamento"}
          </Button>
        )
      ) : (
        <div className="space-y-3">
          {!allowed && (
            <p role="alert" className="text-xs text-destructive">
              Não foi possível confirmar a autorização para editar a contraparte.
            </p>
          )}
          <Label htmlFor="entry-company-search">Empresa cliente ou fornecedora</Label>
          <SearchCreateField
            id="entry-company-search"
            label="Empresa do lançamento"
            text={allowed ? (selected?.name ?? text) : ""}
            selectedId={allowed ? (selected?.id ?? null) : null}
            options={options.map((company) => ({ id: company.id, label: company.name }))}
            loading={allowed && (query.isFetching || debouncing)}
            searched={allowed && !debouncing && term.length >= 2 && query.isSuccess}
            error={
              allowed && query.isError ? "Não foi possível buscar as empresas disponíveis." : null
            }
            disabled={!allowed || busy}
            onTextChange={(value) => {
              setText(value.slice(0, 120));
              setSelected(null);
            }}
            onPick={(option) => {
              const company = options.find((item) => item.id === option.id);
              if (company) {
                setSelected(company);
                setText(company.name);
              }
            }}
            onClear={() => {
              setSelected(null);
              setText("");
            }}
            onRetry={() => void query.refetch()}
          />
          <p className="text-xs text-muted-foreground">
            Selecionar não salva. Confira o cadastro e confirme explicitamente; empresas com o mesmo
            nome não são associadas automaticamente. Este ajuste altera somente a empresa
            contraparte do título, antes da associação ao contrato.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" disabled={busy} onClick={close}>
              Cancelar identificação
            </Button>
            <Button
              size="sm"
              disabled={!allowed || !selected || selected.id === currentCompanyId || busy}
              onClick={() => void save()}
            >
              {busy ? "Salvando empresa…" : "Salvar empresa do lançamento"}
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}
