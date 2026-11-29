// Internal operational links; commercial values stay in each authorized contract.
import { useEffect, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { useAuth } from "@/lib/auth";
import { usePermissions } from "@/lib/access-control/use-permissions";
import { getWorkCapabilities } from "@/lib/access-control/work-core.functions";
import { readViewAs } from "@/lib/view-as-client";
import { useDebouncedValue } from "@/lib/use-debounced-value";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Label } from "@/components/ui/label";
import { SearchCreateField } from "@/components/ui/search-create-field";
import { confirmDialog } from "@/components/ui/confirm-dialog";
import {
  listPurchaseSales,
  setPurchaseSale,
  searchAdditionalPurchaseSales,
} from "@/lib/contracts/purchase-from-sale.functions";
import { PURCHASE_ALLOCATION_LIMITS } from "@/lib/contracts/purchase-project-allocations";
import type { PurchaseSaleRow } from "@/lib/contracts/purchase-from-sale.server";

const fmt = (value: string | null) =>
  value ? new Date(`${value.slice(0, 10)}T00:00:00`).toLocaleDateString("pt-BR") : "—";

export function PurchaseSalesPanel(props: {
  contractId: string;
  role: "provider" | "client";
  canEdit: boolean;
}) {
  const { user } = useAuth();
  const p = usePermissions();
  const viewAs = readViewAs();
  const identity = `${user?.id}:${p.workspaceId}:${Array.from(p.permissions ?? [])
    .sort()
    .join(
      "|",
    )}:${viewAs?.viewId}:${viewAs?.readOnly}:${viewAs?.mode}:${props.contractId}:${props.role}`;
  return <PurchaseSalesBody key={identity} {...props} contextKey={identity} />;
}

function PurchaseSalesBody({
  contractId,
  role,
  canEdit,
  contextKey,
}: {
  contractId: string;
  role: "provider" | "client";
  canEdit: boolean;
  contextKey: string;
}) {
  const { user } = useAuth();
  const p = usePermissions();
  const viewAs = readViewAs();
  const ready =
    !!user?.id &&
    !!p.workspaceId &&
    !p.isLoading &&
    !p.isError &&
    p.canAny(["own", "team", "workspace"].map((scope) => `techcontracts.contracts.view.${scope}`));
  const canUpdate =
    ready &&
    canEdit &&
    !viewAs?.readOnly &&
    viewAs?.mode !== "role" &&
    p.canAny(
      ["own", "team", "workspace"].map((scope) => `techcontracts.contracts.update.${scope}`),
    );
  const qc = useQueryClient();
  const list = useServerFn(listPurchaseSales);
  const setLink = useServerFn(setPurchaseSale);
  const search = useServerFn(searchAdditionalPurchaseSales);
  const capabilities = useServerFn(getWorkCapabilities);
  const [text, setText] = useState("");
  const [selected, setSelected] = useState<{ id: string; label: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const term = useDebouncedValue(text, 300).trim();
  const mounted = useRef(false);
  const current = useRef(contextKey);
  current.current = contextKey;
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const q = useQuery({
    queryKey: ["purchase-sales", contextKey],
    queryFn: () => list({ data: { contractId } }),
    enabled: ready,
    retry: false,
    staleTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
  });
  const rows: PurchaseSaleRow[] = q.data?.rows ?? [];
  const redacted = !!q.data?.redacted || (!!q.data && q.data.role !== role);
  const editable = canUpdate && !q.isError && !q.isFetching && !!q.data && !redacted;
  const isPurchase = role === "client";
  const targets = useQuery({
    queryKey: ["purchase-sale-target-capabilities", contextKey, rows.map((row) => row.id).sort()],
    queryFn: () =>
      capabilities({
        data: { resource: "techcontracts.contracts", ids: rows.map((row) => row.id) },
      }),
    enabled: editable && !isPurchase && rows.length > 0,
    retry: false,
    staleTime: 0,
  });
  const optionsQuery = useQuery({
    queryKey: ["additional-purchase-sales-picker", contextKey, term],
    queryFn: () => search({ data: { purchaseId: contractId, search: term } }),
    enabled: editable && isPurchase && !selected && term.length >= 2,
    retry: false,
    staleTime: 0,
  });
  const debouncing = term !== text.trim();
  const options =
    editable && !debouncing && !optionsQuery.isFetching && !optionsQuery.isError
      ? (optionsQuery.data ?? [])
      : [];
  async function change(saleId: string, link: boolean, purchaseId = contractId) {
    const targetAllowed =
      isPurchase ||
      (!targets.isFetching &&
        !targets.isError &&
        targets.data?.some((row) => row.id === purchaseId && row.can_update));
    if (!editable || busy || !targetAllowed) return;
    const expected = contextKey;
    setBusy(true);
    try {
      await setLink({ data: { purchaseId, saleId, link } });
      if (!mounted.current || current.current !== expected) return;
      toast.success(link ? "Venda incluída." : "Vínculo removido.");
      setSelected(null);
      setText("");
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["purchase-sales"] }),
        qc.invalidateQueries({ queryKey: ["purchase-project-allocations"] }),
        qc.invalidateQueries({ queryKey: ["project-purchase-allocations"] }),
      ]);
    } catch (error) {
      if (mounted.current && current.current === expected)
        toast.error(error instanceof Error ? error.message : "Não foi possível alterar o vínculo.");
    } finally {
      if (mounted.current) setBusy(false);
    }
  }
  if (!ready) return null;
  if (!isPurchase && !q.isLoading && !q.isError && !redacted && rows.length === 0) return null;
  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-base">
          {isPurchase ? "Vendas atendidas" : "Contratos de compra que também atendem esta venda"}
        </CardTitle>
        <p className="text-xs text-muted-foreground">
          {isPurchase
            ? "Uma compra pode atender várias vendas, cada uma com seu negócio e suas condições próprias. A lista mostra apenas contratos e negócios disponíveis neste acesso. A venda principal é preservada."
            : "Compras disponíveis neste acesso, ligadas internamente a esta venda como venda adicional."}
        </p>
      </CardHeader>
      <CardContent className="space-y-3">
        {q.isLoading ? (
          <Skeleton className="h-16 w-full" />
        ) : q.isError ? (
          <div role="alert" className="space-y-2 text-sm">
            <p>Não foi possível carregar as vendas.</p>
            <Button type="button" size="sm" variant="outline" onClick={() => void q.refetch()}>
              Tentar novamente
            </Button>
          </div>
        ) : redacted ? (
          <p className="text-sm text-muted-foreground">
            Há vínculos indisponíveis para este acesso. A lista parcial não será usada para editar
            relações ou sugerir vigência.
          </p>
        ) : rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nenhuma venda visível neste acesso.</p>
        ) : (
          <ul className="space-y-3">
            {rows.map((row) => {
              const canRemove =
                editable &&
                !row.primary &&
                (isPurchase ||
                  (!targets.isFetching &&
                    !targets.isError &&
                    targets.data?.some((target) => target.id === row.id && target.can_update)));
              return (
                <li key={row.id} className="flex flex-wrap items-center gap-3 text-sm">
                  <div className="min-w-0 flex-1">
                    <Link
                      to="/contracts/$id"
                      params={{ id: row.id }}
                      className="block truncate font-medium text-primary hover:underline"
                    >
                      {row.title ?? row.number ?? "Contrato"}
                    </Link>
                    <p className="text-xs text-muted-foreground">
                      {row.number ?? "Sem número"} · {fmt(row.starts_at)} → {fmt(row.ends_at)}
                      {row.deal_id && (
                        <>
                          {" "}
                          · Negócio:{" "}
                          <Link
                            to="/deals/$id"
                            params={{ id: row.deal_id }}
                            className="hover:underline"
                          >
                            {row.deal_title ?? "abrir"}
                          </Link>
                        </>
                      )}
                    </p>
                  </div>
                  {row.primary && <Badge variant="secondary">Principal</Badge>}
                  {canRemove && (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      disabled={busy}
                      onClick={async () => {
                        if (await confirmDialog("Remover o vínculo entre a compra e esta venda?")) {
                          if (isPurchase) void change(row.id, false);
                          else void change(contractId, false, row.id);
                        }
                      }}
                    >
                      Remover vínculo
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {editable && isPurchase && (
          <div className="space-y-2">
            <Label htmlFor={`purchase-add-sale-${contractId}`}>Adicionar venda</Label>
            <SearchCreateField
              id={`purchase-add-sale-${contractId}`}
              label="Contrato de venda"
              text={selected?.label ?? text}
              selectedId={selected?.id ?? null}
              options={options}
              disabled={busy}
              loading={optionsQuery.isFetching || debouncing}
              searched={!debouncing && term.length >= 2 && optionsQuery.isSuccess}
              error={optionsQuery.isError ? "Não foi possível buscar as vendas disponíveis." : null}
              onTextChange={(value) => {
                setText(value.slice(0, PURCHASE_ALLOCATION_LIMITS.search));
                setSelected(null);
              }}
              onPick={(option) => {
                const row = options.find((candidate) => candidate.id === option.id);
                if (row) {
                  setSelected(row);
                  setText(row.label);
                }
              }}
              onClear={() => {
                setSelected(null);
                setText("");
              }}
              onRetry={() => void optionsQuery.refetch()}
            />
            <p className="text-xs text-muted-foreground">
              Selecionar não salva nem cria contrato. Prepare uma nova venda no cadastro oficial em
              outra aba, se necessário.
            </p>
            <Button
              type="button"
              size="sm"
              disabled={!selected || busy}
              onClick={() => selected && void change(selected.id, true)}
            >
              Incluir
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
