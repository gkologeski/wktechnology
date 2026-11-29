import { useState } from "react";
import { usePermissions } from "@/lib/access-control/use-permissions";
import { readViewAs } from "@/lib/view-as-client";
import { useQuery } from "@tanstack/react-query";
import { SearchCreateField } from "@/components/ui/search-create-field";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { useDebouncedValue } from "@/lib/use-debounced-value";
import {
  PURCHASE_ALLOCATION_BASIS_POINTS,
  PURCHASE_ALLOCATION_LIMITS,
  PURCHASE_ALLOCATION_PERMISSIONS,
  type PurchaseAllocationCandidate,
} from "@/lib/contracts/purchase-project-allocations";

export type AllocationDraft = {
  project: PurchaseAllocationCandidate;
  percent: string;
  deals: { deal: PurchaseAllocationCandidate; percent: string }[];
};

/** Empty remains undistributed; percentages never receive a guessed default. */
export function parseAllocationPercent(value: string): number | null | undefined {
  const text = value.trim();
  if (!text) return null;
  if (!/^\d{1,3}([.,]\d{1,2})?$/.test(text)) return undefined;
  const [whole, decimal = ""] = text.replace(",", ".").split(".");
  const result = Number(whole) * 100 + Number(decimal.padEnd(2, "0"));
  return result <= PURCHASE_ALLOCATION_BASIS_POINTS ? result : undefined;
}

export function allocationPercent(value: number | null | undefined) {
  return value == null
    ? "Não distribuído"
    : `${new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 2 }).format(value / 100)}%`;
}

export function allocationInput(value: number | null | undefined) {
  return value == null ? "" : String(value / 100).replace(".", ",");
}

export function AllocationPicker({
  label,
  id,
  contextKey,
  disabled,
  excluded,
  load,
  onPick,
}: {
  label: string;
  id: string;
  contextKey: string;
  disabled: boolean;
  excluded: string[];
  load: (search: string) => Promise<PurchaseAllocationCandidate[]>;
  onPick: (candidate: PurchaseAllocationCandidate) => void;
}) {
  const p = usePermissions();
  const viewAs = readViewAs();
  const locked =
    disabled ||
    p.isLoading ||
    p.isError ||
    !p.workspaceId ||
    viewAs?.readOnly ||
    viewAs?.mode === "role" ||
    !p.can(PURCHASE_ALLOCATION_PERMISSIONS.view) ||
    !p.can(PURCHASE_ALLOCATION_PERMISSIONS.manage);
  const [text, setText] = useState("");
  const term = useDebouncedValue(text, 300).trim();
  const debouncing = text.trim() !== term;
  const result = useQuery({
    queryKey: ["purchase-allocation-picker", contextKey, id, term],
    queryFn: () => load(term),
    enabled: !locked && term.length >= 2,
    retry: false,
    staleTime: 0,
  });
  const options =
    locked || result.isFetching || result.isError || debouncing
      ? []
      : (result.data ?? []).filter((item) => !excluded.includes(item.id));
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{label}</Label>
      <SearchCreateField
        id={id}
        label={label}
        text={locked ? "" : text}
        selectedId={null}
        options={options}
        disabled={locked}
        loading={!locked && (result.isFetching || debouncing)}
        searched={!locked && !debouncing && term.length >= 2 && result.isSuccess}
        error={
          !locked && result.isError ? "Não foi possível buscar os registros disponíveis." : null
        }
        onTextChange={(value) => {
          if (!locked) setText(value.slice(0, PURCHASE_ALLOCATION_LIMITS.search));
        }}
        onPick={(option) => {
          const selected = options.find((candidate) => candidate.id === option.id);
          if (selected && !locked) {
            onPick(selected);
            setText("");
          }
        }}
        onClear={() => {
          if (!locked) setText("");
        }}
        onRetry={() => {
          if (!locked) void result.refetch();
        }}
      />
    </div>
  );
}

export function AllocationPercentages({
  items,
  onChange,
  disabled,
  contextKey,
  loadDeals,
}: {
  items: AllocationDraft[];
  onChange: (items: AllocationDraft[]) => void;
  disabled: boolean;
  contextKey: string;
  loadDeals: (projectId: string, search: string) => Promise<PurchaseAllocationCandidate[]>;
}) {
  const p = usePermissions();
  const viewAs = readViewAs();
  const locked =
    disabled ||
    p.isLoading ||
    p.isError ||
    !p.workspaceId ||
    viewAs?.readOnly ||
    viewAs?.mode === "role" ||
    !p.can(PURCHASE_ALLOCATION_PERMISSIONS.view) ||
    !p.can(PURCHASE_ALLOCATION_PERMISSIONS.manage);
  const [expanded, setExpanded] = useState<Set<string>>(
    () => new Set(items.filter((item) => item.deals.length > 0).map((item) => item.project.id)),
  );
  const totalDeals = items.reduce((sum, item) => sum + item.deals.length, 0);
  const change = (index: number, next: AllocationDraft) => {
    if (!locked) onChange(items.map((item, position) => (position === index ? next : item)));
  };
  return (
    <div className="space-y-5">
      <p className="text-sm text-muted-foreground">
        Informe a parcela do custo da compra destinada a cada projeto. Deixar vazio mantém o projeto
        sem distribuição. As horas vendidas não definem estes percentuais.
      </p>
      <p className="text-xs text-muted-foreground" aria-live="polite">
        Projetos: {items.length}/{PURCHASE_ALLOCATION_LIMITS.projects} · Relações projeto-negócio:{" "}
        {totalDeals}/{PURCHASE_ALLOCATION_LIMITS.totalDeals}. Até {PURCHASE_ALLOCATION_LIMITS.deals}{" "}
        negócios por projeto.
      </p>
      {totalDeals >= PURCHASE_ALLOCATION_LIMITS.totalDeals && (
        <p
          role={totalDeals > PURCHASE_ALLOCATION_LIMITS.totalDeals ? "alert" : "status"}
          className="text-sm"
        >
          {totalDeals > PURCHASE_ALLOCATION_LIMITS.totalDeals
            ? "O limite global foi excedido. Revise os vínculos antes de continuar."
            : "Limite global atingido. Remova uma relação para incluir outro negócio."}{" "}
          Nenhum vínculo será removido automaticamente.
        </p>
      )}
      {!items.length && <p className="text-sm">Esta revisão ficará sem projetos associados.</p>}
      {items.map((item, index) => {
        const projectValue = parseAllocationPercent(item.percent);
        const dealValues = item.deals.map((row) => parseAllocationPercent(row.percent));
        const sum = dealValues.reduce<number>((total, value) => total + (value ?? 0), 0);
        const validDeals =
          dealValues.every((value) => value != null) && sum <= PURCHASE_ALLOCATION_BASIS_POINTS;
        return (
          <section
            key={item.project.id}
            aria-label={`Distribuição de ${item.project.label}`}
            className="space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-medium">{item.project.label}</h3>
              <div className="w-44 space-y-1">
                <Label htmlFor={`project-percent-${index}`}>Percentual da compra (%)</Label>
                <Input
                  id={`project-percent-${index}`}
                  inputMode="decimal"
                  value={item.percent}
                  disabled={locked}
                  placeholder="Não distribuído"
                  onChange={(event) => change(index, { ...item, percent: event.target.value })}
                />
              </div>
            </div>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={locked || projectValue == null}
              onClick={() => {
                if (!locked)
                  setExpanded((previous) => {
                    const next = new Set(previous);
                    if (next.has(item.project.id)) next.delete(item.project.id);
                    else next.add(item.project.id);
                    return next;
                  });
              }}
            >
              {expanded.has(item.project.id)
                ? "Ocultar negócios"
                : "Distribuir entre negócios (opcional)"}
            </Button>
            {expanded.has(item.project.id) && (
              <div className="space-y-3 pl-3">
                <p className="text-xs text-muted-foreground">
                  Estes percentuais são relativos somente à parcela deste projeto. Os negócios
                  precisam pertencer ao projeto e a uma venda atendida pela compra.
                </p>
                {item.deals.map((row, dealIndex) => (
                  <div key={row.deal.id} className="flex flex-wrap items-end gap-2">
                    <div className="min-w-0 flex-1 space-y-1">
                      <Label htmlFor={`deal-percent-${index}-${dealIndex}`}>
                        {row.deal.label} — % dentro do projeto
                      </Label>
                      <Input
                        id={`deal-percent-${index}-${dealIndex}`}
                        inputMode="decimal"
                        value={row.percent}
                        disabled={locked}
                        onChange={(event) =>
                          change(index, {
                            ...item,
                            deals: item.deals.map((value, position) =>
                              position === dealIndex
                                ? { ...value, percent: event.target.value }
                                : value,
                            ),
                          })
                        }
                      />
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      disabled={locked}
                      onClick={() =>
                        change(index, {
                          ...item,
                          deals: item.deals.filter((_, position) => position !== dealIndex),
                        })
                      }
                    >
                      Remover negócio
                    </Button>
                  </div>
                ))}
                {item.deals.length < PURCHASE_ALLOCATION_LIMITS.deals &&
                  totalDeals < PURCHASE_ALLOCATION_LIMITS.totalDeals && (
                    <AllocationPicker
                      id={`allocation-deal-${index}`}
                      label={`Negócio para ${item.project.label}`}
                      contextKey={`${contextKey}:${item.project.id}`}
                      disabled={locked || projectValue == null}
                      excluded={item.deals.map((row) => row.deal.id)}
                      load={(search) => loadDeals(item.project.id, search)}
                      onPick={(deal) => {
                        if (
                          totalDeals < PURCHASE_ALLOCATION_LIMITS.totalDeals &&
                          item.deals.length < PURCHASE_ALLOCATION_LIMITS.deals
                        )
                          change(index, { ...item, deals: [...item.deals, { deal, percent: "" }] });
                      }}
                    />
                  )}
                {item.deals.length > 0 && (
                  <p className="text-xs text-muted-foreground">
                    {validDeals ? (
                      <>
                        A distribuir dentro do projeto:{" "}
                        {allocationPercent(PURCHASE_ALLOCATION_BASIS_POINTS - sum)}
                      </>
                    ) : (
                      "Confira a distribuição entre os negócios."
                    )}
                  </p>
                )}
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}
