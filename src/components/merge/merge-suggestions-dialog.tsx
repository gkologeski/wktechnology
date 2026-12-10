import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { GitMerge, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { EmptyState } from "@/components/techhire/ui";
import { MergeAllowed } from "@/components/merge/merge-allowed";
import { MergeRecordDialog } from "@/components/merge/merge-record-dialog";
import {
  MERGE_CONFIG,
  mergeRecordSubtitle,
  mergeRecordTitle,
  type MergeEntity,
} from "@/lib/merge/merge-config";
import { listMergeSuggestions } from "@/lib/merge/merge.functions";

type Row = Record<string, unknown> & { id: string };

/** Botão "Mesclar duplicados" do topo da listagem; some sem permissão de mesclar. */
export function MergeDuplicatesButton(props: { entity: MergeEntity; size?: "sm" | "default" }) {
  const [open, setOpen] = useState(false);
  return (
    <MergeAllowed entity={props.entity}>
      <Button variant="outline" size={props.size ?? "sm"} onClick={() => setOpen(true)}>
        <GitMerge className="mr-1.5 h-4 w-4" /> Mesclar duplicados
      </Button>
      {open && <MergeSuggestionsDialog entity={props.entity} onClose={() => setOpen(false)} />}
    </MergeAllowed>
  );
}

/** Ação "Mesclar" da barra inferior: só habilita com exatamente 2 registros selecionados. */
export function MergeSelectedButton(props: {
  entity: MergeEntity;
  ids: string[];
  onMerged?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const qc = useQueryClient();
  const ids = useMemo(() => [...new Set(props.ids)], [props.ids]);
  const enabled = ids.length === 2;
  return (
    <MergeAllowed entity={props.entity}>
      <Button
        variant="ghost"
        size="sm"
        className="h-7"
        disabled={!enabled}
        title={
          enabled ? "Mesclar os 2 selecionados" : "Selecione exatamente 2 registros diferentes"
        }
        onClick={() => setOpen(true)}
      >
        <GitMerge className="mr-1 h-3.5 w-3.5" /> Mesclar
      </Button>
      {open && enabled && (
        <MergeRecordDialog
          entity={props.entity}
          current={{ id: ids[0] }}
          initialOtherId={ids[1]}
          onClose={() => setOpen(false)}
          onMerged={() => {
            setOpen(false);
            void qc.invalidateQueries();
            props.onMerged?.();
          }}
        />
      )}
    </MergeAllowed>
  );
}

function MergeSuggestionsDialog(props: { entity: MergeEntity; onClose: () => void }) {
  const { entity } = props;
  const cfg = MERGE_CONFIG[entity];
  const qc = useQueryClient();
  const listFn = useServerFn(listMergeSuggestions);
  const [pair, setPair] = useState<{ a: Row; b: Row } | null>(null);
  const [done, setDone] = useState<Set<string>>(new Set());
  const q = useQuery({
    queryKey: ["merge", "suggestions", entity],
    queryFn: () => listFn({ data: { entity } }),
    staleTime: 60_000,
  });
  const pairs = useMemo(
    () =>
      (q.data?.pairs ?? []).filter((p) => !done.has(String(p.a.id)) && !done.has(String(p.b.id))),
    [q.data, done],
  );

  if (pair)
    return (
      <MergeRecordDialog
        entity={entity}
        current={pair.a}
        initialOtherId={String(pair.b.id)}
        onClose={() => setPair(null)}
        onMerged={() => {
          setDone((s) => new Set([...s, String(pair.a.id), String(pair.b.id)]));
          setPair(null);
          void qc.invalidateQueries({
            predicate: (query) =>
              !(query.queryKey[0] === "merge" && query.queryKey[1] === "suggestions"),
          });
        }}
      />
    );

  return (
    <Dialog open onOpenChange={(o) => !o && props.onClose()}>
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle>Sugestões para mesclar {cfg.plural}</DialogTitle>
          <DialogDescription>
            Pares de prováveis duplicados. Abra um par para comparar campo a campo antes de mesclar.
          </DialogDescription>
        </DialogHeader>
        <div className="max-h-[60vh] overflow-y-auto rounded-md border divide-y" aria-live="polite">
          {q.isLoading ? (
            <div className="flex items-center gap-2 p-4 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" /> Procurando duplicados…
            </div>
          ) : q.error ? (
            <div className="space-y-2 p-4 text-sm">
              <p className="text-destructive">
                {q.error instanceof Error ? q.error.message : "Erro ao buscar sugestões."}
              </p>
              <Button variant="outline" size="sm" onClick={() => void q.refetch()}>
                Tentar novamente
              </Button>
            </div>
          ) : pairs.length === 0 ? (
            <EmptyState
              icon={GitMerge}
              title="Nenhuma sugestão"
              description={`Não encontramos ${cfg.plural} prováveis duplicados.`}
              compact
            />
          ) : (
            pairs.map((p) => (
              <div
                key={`${p.a.id}|${p.b.id}`}
                className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 p-3"
              >
                <div className="min-w-0 space-y-1">
                  <div className="grid grid-cols-1 gap-1 sm:grid-cols-2">
                    {[p.a, p.b].map((r) => (
                      <div key={String(r.id)} className="min-w-0">
                        <p className="truncate text-sm font-medium">
                          {mergeRecordTitle(entity, r)}
                        </p>
                        <p className="truncate text-xs text-muted-foreground">
                          {mergeRecordSubtitle(entity, r) || "—"}
                        </p>
                      </div>
                    ))}
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {p.reasons.map((r) => (
                      <span
                        key={r}
                        className="rounded-full bg-primary/10 px-2 py-0.5 text-xs text-primary"
                      >
                        {r}
                      </span>
                    ))}
                  </div>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  className="shrink-0"
                  onClick={() => setPair({ a: p.a as Row, b: p.b as Row })}
                  aria-label={`Mesclar ${mergeRecordTitle(entity, p.a)} com ${mergeRecordTitle(entity, p.b)}`}
                >
                  <GitMerge className="mr-1 h-3.5 w-3.5" /> Mesclar
                </Button>
              </div>
            ))
          )}
        </div>
        {q.data?.truncated && (
          <p className="text-xs text-muted-foreground">
            Analisados os {q.data.scanned.toLocaleString("pt-BR")} registros mais recentes.
          </p>
        )}
      </DialogContent>
    </Dialog>
  );
}
