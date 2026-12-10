import { moveInStages } from "@/lib/merge/merge-stages";
import { useEffect, useMemo, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ArrowLeftRight, GitMerge, Loader2, Search } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { MergeAllowed } from "@/components/merge/merge-allowed";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  MERGE_CONFIG,
  defaultFieldChoices,
  fieldsFromSecondary,
  mergeRecordSubtitle,
  mergeRecordTitle,
  similarityScore,
  type MergeEntity,
} from "@/lib/merge/merge-config";
import {
  getMergeComparison,
  listRecordMerges,
  mergeRecords,
  revertMergeStage,
  stageMergeChunk,
  searchMergeCandidates,
  undoRecordMerge,
} from "@/lib/merge/merge.functions";

type Row = Record<string, unknown>;
type Choice = "primary" | "secondary";

const show = (v: unknown) => (v === null || v === undefined || v === "" ? "—" : String(v));

/** Botão "Mesclar" da ficha; some quando a pessoa não pode mesclar este cadastro. */
export function MergeRecordButton(props: {
  entity: MergeEntity;
  recordId: string;
  record: Row | null | undefined;
  onMerged?: (primaryId: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const listFn = useServerFn(listRecordMerges);
  const undoFn = useServerFn(undoRecordMerge);
  const qc = useQueryClient();
  const merges = useQuery({
    queryKey: ["merge", "list", props.entity, props.recordId],
    queryFn: () => listFn({ data: { entity: props.entity, primaryId: props.recordId } }),
  });
  const undo = useMutation({
    mutationFn: (mergeId: string) => undoFn({ data: { mergeId } }),
    onSuccess: () => {
      toast.success("Mesclagem desfeita");
      void qc.invalidateQueries();
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Não foi possível desfazer."),
  });
  const last = merges.data?.merges[0];
  const cfg = MERGE_CONFIG[props.entity];
  return (
    <MergeAllowed entity={props.entity}>
      {last && (
        <Button
          variant="ghost"
          size="sm"
          disabled={undo.isPending}
          onClick={() => undo.mutate(last.id)}
          title={`Desfazer a última mesclagem (${new Date(last.merged_at).toLocaleDateString("pt-BR")})`}
        >
          {undo.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
          Desfazer mesclagem
        </Button>
      )}
      <Button
        variant="outline"
        size="sm"
        onClick={() => setOpen(true)}
        aria-label={`Mesclar ${cfg.singular}`}
        disabled={!props.record}
      >
        <GitMerge className="h-4 w-4" /> Mesclar
      </Button>
      {open && props.record && (
        <MergeRecordDialog
          entity={props.entity}
          current={props.record}
          onClose={() => setOpen(false)}
          onMerged={(id) => {
            setOpen(false);
            void qc.invalidateQueries();
            props.onMerged?.(id);
          }}
        />
      )}
    </MergeAllowed>
  );
}

export function MergeRecordDialog(props: {
  entity: MergeEntity;
  current: Row;
  /** Já abre na comparação com este registro (vindo das sugestões ou da seleção do grid). */
  initialOtherId?: string;
  onClose: () => void;
  onMerged: (primaryId: string) => void;
}) {
  const { entity, current } = props;
  const cfg = MERGE_CONFIG[entity];
  const currentId = String(current["id"]);
  const [q, setQ] = useState("");
  const [debounced, setDebounced] = useState("");
  const [otherId, setOtherId] = useState<string | null>(
    props.initialOtherId && props.initialOtherId !== currentId ? props.initialOtherId : null,
  );
  const [progress, setProgress] = useState<number | null>(null);
  const [swapped, setSwapped] = useState(false);
  const [choices, setChoices] = useState<Record<string, Choice>>({});
  const searchFn = useServerFn(searchMergeCandidates);
  const compareFn = useServerFn(getMergeComparison);
  const mergeFn = useServerFn(mergeRecords);
  const stageFn = useServerFn(stageMergeChunk);
  const revertFn = useServerFn(revertMergeStage);

  useEffect(() => {
    const t = setTimeout(() => setDebounced(q), 300);
    return () => clearTimeout(t);
  }, [q]);

  const initialTerm = useMemo(() => {
    if (entity === "companies") return String(current["domain"] ?? current["name"] ?? "");
    if (entity === "deals") return String(current["name"] ?? "");
    return String(current["email"] ?? mergeRecordTitle(entity, current));
  }, [entity, current]);

  const term = debounced || initialTerm;
  const search = useQuery({
    queryKey: ["merge", "search", entity, currentId, term],
    queryFn: () => searchFn({ data: { entity, excludeId: currentId, q: term } }),
    enabled: !otherId,
  });
  const ranked = useMemo(
    () =>
      [...(search.data?.rows ?? [])].sort(
        (a, b) => similarityScore(entity, current, b) - similarityScore(entity, current, a),
      ),
    [search.data, entity, current],
  );

  const primaryId = swapped && otherId ? otherId : currentId;
  const secondaryId = swapped && otherId ? currentId : otherId;
  const compare = useQuery({
    queryKey: ["merge", "compare", entity, primaryId, secondaryId],
    queryFn: () => compareFn({ data: { entity, primaryId, secondaryId: secondaryId! } }),
    enabled: !!secondaryId,
  });
  const reverse = useQuery({
    queryKey: ["merge", "compare", entity, secondaryId, primaryId],
    queryFn: () => compareFn({ data: { entity, primaryId: secondaryId!, secondaryId: primaryId } }),
    enabled: !!secondaryId,
  });
  useEffect(() => {
    if (compare.data)
      setChoices(defaultFieldChoices(entity, compare.data.primary, compare.data.secondary));
  }, [compare.data, entity]);

  const merge = useMutation({
    mutationFn: async () => {
      const c = compare.data!;
      const pair = { entity, primaryId, secondaryId: secondaryId! };
      try {
        // Vínculos numerosos (ex.: milhares de atividades) vão em etapas curtas antes da mesclagem final.
        await moveInStages((limit) => stageFn({ data: { ...pair, limit } }), setProgress);
        return await mergeFn({
          data: { ...pair, fields: fieldsFromSecondary(entity, choices, c.primary, c.secondary) },
        });
      } catch (e) {
        await revertFn({ data: pair }).catch(() => undefined);
        throw e;
      } finally {
        setProgress(null);
      }
    },
    onSuccess: () => {
      toast.success(`Registros mesclados. Você pode desfazer por 30 dias.`);
      props.onMerged(primaryId);
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Não foi possível mesclar."),
  });

  const totalRefs = (compare.data?.refs ?? []).reduce((s, r) => s + Number(r.count), 0);
  const reverseRefs = reverse.data
    ? reverse.data.refs.reduce((s, r) => s + Number(r.count), 0)
    : null;

  return (
    <Dialog open onOpenChange={(o) => !o && !merge.isPending && props.onClose()}>
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle>Mesclar {cfg.plural}</DialogTitle>
          <DialogDescription>
            O registro principal mantém o histórico e recebe todos os vínculos do outro, que fica
            arquivado como mesclado. É possível desfazer por 30 dias.
          </DialogDescription>
        </DialogHeader>

        {!otherId ? (
          <div className="space-y-3">
            <div className="relative">
              <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input
                aria-label={`Buscar ${cfg.singular} para mesclar`}
                placeholder={`Buscar ${cfg.singular} por nome, e-mail, telefone…`}
                className="pl-8"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                autoFocus
              />
            </div>
            <p className="text-xs text-muted-foreground">
              {debounced ? "Resultados da busca" : "Sugestões parecidas com este registro"}
            </p>
            <div className="max-h-80 overflow-y-auto rounded-md border divide-y" aria-live="polite">
              {search.isLoading ? (
                <div className="p-4 text-sm text-muted-foreground">Buscando…</div>
              ) : search.error ? (
                <div className="p-4 text-sm text-destructive">
                  {search.error instanceof Error ? search.error.message : "Erro na busca."}
                </div>
              ) : ranked.length === 0 ? (
                <div className="p-4 text-sm text-muted-foreground">
                  Nenhum {cfg.singular} encontrado. Tente outro termo.
                </div>
              ) : (
                ranked.map((r) => (
                  <button
                    key={String(r["id"])}
                    type="button"
                    className="flex w-full items-center justify-between gap-3 p-3 text-left hover:bg-muted/60 focus-visible:outline-2 focus-visible:outline-ring"
                    onClick={() => setOtherId(String(r["id"]))}
                  >
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-medium">
                        {mergeRecordTitle(entity, r)}
                      </span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {mergeRecordSubtitle(entity, r)}
                      </span>
                    </span>
                    {similarityScore(entity, current, r) >= 3 && (
                      <span className="shrink-0 rounded-full bg-primary/10 px-2 py-0.5 text-xs text-primary">
                        Provável duplicado
                      </span>
                    )}
                  </button>
                ))
              )}
            </div>
          </div>
        ) : compare.isLoading ? (
          <div className="p-6 text-sm text-muted-foreground">Carregando comparação…</div>
        ) : compare.error ? (
          <div className="space-y-2 p-4 text-sm">
            <p className="text-destructive">
              {compare.error instanceof Error ? compare.error.message : "Erro ao comparar."}
            </p>
            <Button variant="outline" size="sm" onClick={() => setOtherId(null)}>
              Escolher outro registro
            </Button>
          </div>
        ) : compare.data ? (
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <p className="text-sm">
                Principal: <strong>{mergeRecordTitle(entity, compare.data.primary)}</strong>
              </p>
              <Button variant="ghost" size="sm" onClick={() => setSwapped((s) => !s)}>
                <ArrowLeftRight className="h-4 w-4" /> Inverter principal
              </Button>
            </div>
            {reverseRefs !== null && reverseRefs < totalRefs && (
              <p
                className="rounded-md border border-warning/40 bg-warning/10 p-2 text-xs"
                role="status"
              >
                Esta escolha move {totalRefs} vínculo(s). Invertendo o principal, seriam só{" "}
                {reverseRefs}, o que é mais rápido.
              </p>
            )}
            <div className="max-h-80 overflow-y-auto rounded-md border">
              <table className="w-full text-sm">
                <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
                  <tr>
                    <th className="p-2 font-medium">Campo</th>
                    <th className="p-2 font-medium">Principal</th>
                    <th className="p-2 font-medium">Outro registro</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {cfg.fields.map((f) => {
                    const rawA = compare.data.primary[f.key];
                    const rawB = compare.data.secondary[f.key];
                    const same = rawA === rawB;
                    const lbl = compare.data.labels ?? {};
                    const a = typeof rawA === "string" && lbl[rawA] ? lbl[rawA] : rawA;
                    const b = typeof rawB === "string" && lbl[rawB] ? lbl[rawB] : rawB;
                    return (
                      <tr key={f.key}>
                        <td className="p-2 text-muted-foreground">{f.label}</td>
                        {same ? (
                          <td className="p-2" colSpan={2}>
                            {show(a)}
                          </td>
                        ) : (
                          <td className="p-2" colSpan={2}>
                            <RadioGroup
                              className="grid grid-cols-2 gap-2"
                              value={choices[f.key] ?? "primary"}
                              onValueChange={(v) =>
                                setChoices((c) => ({ ...c, [f.key]: v as Choice }))
                              }
                              aria-label={`Valor de ${f.label}`}
                            >
                              <label className="flex min-w-0 items-center gap-2">
                                <RadioGroupItem
                                  value="primary"
                                  aria-label={`${f.label}: ${show(a)}`}
                                />
                                <span className="break-all">{show(a)}</span>
                              </label>
                              <label className="flex min-w-0 items-center gap-2">
                                <RadioGroupItem
                                  value="secondary"
                                  aria-label={`${f.label}: ${show(b)}`}
                                />
                                <span className="break-all">{show(b)}</span>
                              </label>
                            </RadioGroup>
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <p className="text-xs text-muted-foreground">
              {totalRefs > 0
                ? `${totalRefs} vínculo(s) do outro registro (atividades, e-mails, negócios, arquivos etc.) passarão para o principal.`
                : "O outro registro não tem vínculos para mover."}
            </p>
          </div>
        ) : null}

        {merge.isPending && (
          <p className="text-xs text-muted-foreground" role="status" aria-live="polite">
            {progress
              ? `Movendo vínculos em etapas: ${progress} de ${totalRefs} movido(s). Não feche esta janela.`
              : "Mesclando… Não feche esta janela."}
          </p>
        )}
        <DialogFooter>
          {otherId && (
            <Button variant="ghost" onClick={() => (setOtherId(null), setSwapped(false))}>
              Voltar
            </Button>
          )}
          <Button variant="outline" onClick={props.onClose} disabled={merge.isPending}>
            Cancelar
          </Button>
          <MergeAllowed entity={entity}>
            <Button disabled={!compare.data || merge.isPending} onClick={() => merge.mutate()}>
              {merge.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
              {merge.isPending ? "Mesclando…" : "Mesclar"}
            </Button>
          </MergeAllowed>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
