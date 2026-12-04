// Aba "Vínculos": empresas e pessoas canônicas. Só relação exata é aplicada sozinha;
// nome/ambíguo vira sugestão para confirmar ou recusar; desvincular reverte só o rastreado.
import { usePermissions } from "@/lib/access-control/use-permissions";
import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { AlertTriangle, Link2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { EmptyState, SectionHeader, Skeletons, StatusBadge } from "@/components/techhire/ui";
import {
  decideReconciliationSuggestions,
  getReconciliationLinks,
  revertReconciliationLinks,
} from "@/lib/projects/reconciliation.functions";
import { PROVIDER_LABEL, type ReconProvider } from "@/lib/projects/reconciliation-labels";
import { NoteDialog } from "./note-dialog";
import { BATCH_LABEL, MEMBER_LABEL, formatBatchCounts } from "./recon-links-labels";
import { ReconSuggestionsSection, type BlockedNoticeItem } from "./recon-suggestions-section";

function toggle(set: Set<string>, id: string, on: boolean) {
  const n = new Set(set);
  if (on) n.add(id);
  else n.delete(id);
  return n;
}

type DecisionKind = "confirm" | "confirm_alias" | "reject";

export function ReconLinksTab() {
  const { can } = usePermissions();
  const canManage = can("techprojects.reconciliation.manage.workspace");
  const qc = useQueryClient();
  const get = useServerFn(getReconciliationLinks);
  const decide = useServerFn(decideReconciliationSuggestions);
  const revert = useServerFn(revertReconciliationLinks);
  const q = useQuery({ queryKey: ["recon-links"], queryFn: () => get() });
  const [selSugg, setSelSugg] = useState<Set<string>>(new Set());
  const [selPeople, setSelPeople] = useState<Set<string>>(new Set());
  const [selProjects, setSelProjects] = useState<Set<string>>(new Set());
  const [decision, setDecision] = useState<DecisionKind | null>(null);
  const [blockedNotice, setBlockedNotice] = useState<BlockedNoticeItem[]>([]);
  const done = (msg: string) => {
    toast.success(msg);
    void qc.invalidateQueries({ queryKey: ["recon-links"] });
    void qc.invalidateQueries({ queryKey: ["recon-overview"] });
    void qc.invalidateQueries({ queryKey: ["recon-review-history"] });
  };
  const mDecide = useMutation({
    mutationFn: (v: { action: "confirm" | "reject"; allowAlias?: boolean; note: string | null }) =>
      decide({ data: { ids: [...selSugg], ...v } }),
    onSuccess: (res, vars) => {
      const blocked = res.blocked ?? [];
      const byId = new Map((q.data?.suggestions ?? []).map((s) => [s.id, s]));
      setDecision(null);
      if (blocked.length > 0) {
        setBlockedNotice(
          blocked.map((b) => {
            const item = byId.get(b.id);
            return {
              id: b.id,
              subjectName: item?.subjectName ?? "Sem nome",
              candidateName: item?.candidateName ?? "Sem nome",
              reason: b.reason,
            };
          }),
        );
        setSelSugg(new Set(blocked.map((b) => b.id)));
      } else {
        setBlockedNotice([]);
        setSelSugg(new Set());
      }
      if (vars.action === "reject") {
        done(`${res.rejected ?? 0} sugestões recusadas.`);
        return;
      }
      const applied = res.applied ?? res.confirmed ?? 0;
      const rowsLinked = res.rows_linked ?? 0;
      if (applied > 0 && blocked.length > 0) {
        done(
          `${applied} confirmada(s) (${rowsLinked.toLocaleString("pt-BR")} registros ligados); ${blocked.length} bloqueada(s) por já terem outra conta ligada.`,
        );
      } else if (applied === 0 && blocked.length > 0) {
        toast.warning(
          `${blocked.length} sugestão(ões) bloqueada(s): a pessoa já está ligada a outra conta. Use "Confirmar como outra conta da mesma pessoa" com justificativa.`,
        );
      } else {
        done(
          `Decisão registrada (${applied} confirmada(s), ${rowsLinked.toLocaleString("pt-BR")} registros ligados).`,
        );
      }
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const mRevert = useMutation({
    mutationFn: (v: { kind: "company" | "person"; subjectIds: string[] }) => revert({ data: v }),
    onSuccess: (r) => {
      setSelPeople(new Set());
      setSelProjects(new Set());
      done(
        `${r.reverted} vínculos desfeitos; ${r.skipped_changed_since} já tinham mudado e foram mantidos.`,
      );
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const pending = useMemo(
    () => (q.data?.suggestions ?? []).filter((s) => s.status === "suggested"),
    [q.data],
  );
  const selectedPending = useMemo(
    () => pending.filter((s) => selSugg.has(s.id)),
    [pending, selSugg],
  );
  const selectedConflictCount = selectedPending.filter((s) => s.subjectOtherPerson !== null).length;
  const selectedAliasCount = selectedPending.filter(
    (s) => s.aliasOfUser !== null && s.subjectOtherPerson === null,
  ).length;
  const selectedNormalCount = selectedPending.length - selectedAliasCount - selectedConflictCount;
  if (!can("techprojects.reconciliation.view.workspace")) return null;
  if (q.isLoading) return <Skeletons.Card lines={8} />;
  if (q.isError || !q.data)
    return (
      <EmptyState
        icon={AlertTriangle}
        title="Não foi possível carregar os vínculos"
        description={(q.error as Error | null)?.message ?? ""}
        action={<Button onClick={() => void q.refetch()}>Tentar novamente</Button>}
      />
    );
  const d = q.data;
  return (
    <div className="space-y-6">
      <p className="text-sm text-muted-foreground">
        Novas vinculações são feitas em Lotes assistidos. Reversões automáticas de lotes antigos sem
        versão da origem estão bloqueadas: exigem revisão manual para preservar edições posteriores.
      </p>
      <section className="space-y-3 rounded-lg border border-border-subtle bg-surface-2 p-5 shadow-xs">
        <SectionHeader
          title="Vínculos exatos"
          description="Liga projeto à empresa já indicada pela origem (mesmo workspace e sem conflito) e apontamento à pessoa com e-mail único nos dois lados. Alocação só com pessoa, projeto e vigência inequívocos. Ninguém ganha login, convite ou permissão."
          action={
            <Button size="sm" asChild>
              <a href="/projects/settings/imports/reconciliation?tab=review">
                <Link2 className="mr-2 h-4 w-4" aria-hidden />
                Vincular em lotes assistidos
              </a>
            </Button>
          }
        />
        {d.batches.length > 0 ? (
          <ul className="space-y-0.5 text-xs text-text-secondary">
            {d.batches.slice(0, 6).map((b) => {
              const summary = formatBatchCounts((b.counts ?? {}) as Record<string, unknown>);
              return (
                <li key={b.id}>
                  {new Date(b.created_at).toLocaleString("pt-BR", {
                    dateStyle: "short",
                    timeStyle: "short",
                  })}{" "}
                  · {BATCH_LABEL[b.kind] ?? b.kind}
                  {summary ? ` · ${summary}` : ""}
                </li>
              );
            })}
          </ul>
        ) : null}
      </section>

      <ReconSuggestionsSection
        pending={pending}
        selected={selSugg}
        canManage={canManage}
        selectedNormalCount={selectedNormalCount}
        selectedAliasCount={selectedAliasCount}
        selectedConflictCount={selectedConflictCount}
        blockedNotice={blockedNotice}
        onToggle={(id, on) => setSelSugg((x) => toggle(x, id, on))}
        onDismissBlocked={() => setBlockedNotice([])}
        onDecide={(kind) => setDecision(kind)}
      />

      <section className="space-y-3">
        <SectionHeader
          title="Profissionais dos apontamentos"
          description="Pessoa do cadastro ligada aos apontamentos de cada usuário."
          action={
            selPeople.size > 0 && canManage ? (
              <Button
                size="sm"
                variant="outline"
                disabled={mRevert.isPending}
                onClick={() => mRevert.mutate({ kind: "person", subjectIds: [...selPeople] })}
              >
                Desvincular {selPeople.size}
              </Button>
            ) : undefined
          }
        />
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-8" />
              <TableHead>Usuário</TableHead>
              <TableHead>Acesso</TableHead>
              <TableHead className="text-right">Apontamentos</TableHead>
              <TableHead className="text-right">Com pessoa</TableHead>
              <TableHead>Pessoa</TableHead>
              <TableHead className="text-right">Sugestões</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {d.people.map((p) => (
              <TableRow key={p.userId}>
                <TableCell>
                  <Checkbox
                    aria-label={`Selecionar ${p.userName ?? "usuário"}`}
                    disabled={p.linkedByTrace === 0}
                    checked={selPeople.has(p.userId)}
                    onCheckedChange={(c) => setSelPeople((x) => toggle(x, p.userId, Boolean(c)))}
                  />
                </TableCell>
                <TableCell className="max-w-48 truncate">{p.userName ?? "Sem nome"}</TableCell>
                <TableCell>{MEMBER_LABEL[p.memberStatus ?? ""] ?? "Fora do workspace"}</TableCell>
                <TableCell className="text-right tabular-nums">
                  {p.entries.toLocaleString("pt-BR")}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {p.entriesWithPerson.toLocaleString("pt-BR")}
                </TableCell>
                <TableCell className="max-w-48 truncate">
                  {p.persons.length ? (
                    p.persons.map((x) => x.name ?? "Sem nome").join(", ")
                  ) : (
                    <StatusBadge status="onhold" label="Sem pessoa" />
                  )}
                </TableCell>
                <TableCell className="text-right tabular-nums">{p.suggestions}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </section>

      <section className="space-y-3">
        <SectionHeader
          title="Projetos e empresas"
          description="Empresa canônica do cliente de cada projeto."
          action={
            selProjects.size > 0 && canManage ? (
              <Button
                size="sm"
                variant="outline"
                disabled={mRevert.isPending}
                onClick={() => mRevert.mutate({ kind: "company", subjectIds: [...selProjects] })}
              >
                Desvincular {selProjects.size}
              </Button>
            ) : undefined
          }
        />
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-8" />
              <TableHead>Projeto</TableHead>
              <TableHead>Origem</TableHead>
              <TableHead>Empresa</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {d.projects.map((p) => (
              <TableRow key={p.id}>
                <TableCell>
                  <Checkbox
                    aria-label={`Selecionar ${p.name}`}
                    disabled={!p.companyId}
                    checked={selProjects.has(p.id)}
                    onCheckedChange={(c) => setSelProjects((x) => toggle(x, p.id, Boolean(c)))}
                  />
                </TableCell>
                <TableCell className="max-w-64 truncate">{p.name}</TableCell>
                <TableCell>{PROVIDER_LABEL[p.source as ReconProvider] ?? p.source}</TableCell>
                <TableCell className="max-w-64 truncate">
                  {p.companyName ?? <StatusBadge status="onhold" label="Sem empresa" />}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </section>

      <NoteDialog
        open={decision !== null}
        title={
          decision === "confirm_alias"
            ? `Confirmar como outra conta da mesma pessoa (${selSugg.size})`
            : decision === "confirm"
              ? `Confirmar ${selSugg.size} sugestões`
              : `Recusar ${selSugg.size} sugestões`
        }
        description={
          decision === "confirm_alias"
            ? "Liga apenas os apontamentos ainda sem pessoa da conta sugerida, preservando todos os vínculos já existentes nas demais contas. Fica registrado em auditoria com seu nome e pode ser desfeito em Lotes assistidos."
            : decision === "confirm" && selectedAliasCount > 0
              ? `As sugestões válidas serão confirmadas. ${selectedAliasCount} sugestão(ões) cuja pessoa já está ligada a outra conta ficarão bloqueadas para confirmação explícita.`
              : "A decisão fica registrada com seu nome. Confirmar liga só os campos de vínculo e pode ser desfeito."
        }
        requireNote={decision === "confirm_alias"}
        busy={mDecide.isPending}
        onCancel={() => setDecision(null)}
        onConfirm={(note) => {
          if (!decision) return;
          if (decision === "confirm_alias") {
            mDecide.mutate({ action: "confirm", allowAlias: true, note });
          } else {
            mDecide.mutate({ action: decision, allowAlias: false, note });
          }
        }}
      />
    </div>
  );
}
