// Seção de sugestões para revisão na aba Vínculos.
import { usePermissions } from "@/lib/access-control/use-permissions";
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
import { EmptyState, SectionHeader, StatusBadge } from "@/components/techhire/ui";
import { PROVIDER_LABEL, type ReconProvider } from "@/lib/projects/reconciliation-labels";
import { CRITERION_LABEL, formatAliasSummary } from "./recon-links-labels";

export type SuggestionRow = {
  id: string;
  kind: string;
  provider: string;
  criterion: string;
  subjectName: string | null;
  candidateName: string | null;
  unlinkedEntries: number;
  subjectOtherPerson: { id: string; name: string | null } | null;
  aliasOfUser: {
    userId: string;
    userName: string | null;
    memberStatus: string | null;
    entries: number;
    minDate: string | null;
    maxDate: string | null;
    totalAccounts: number;
  } | null;
};

export type BlockedNoticeItem = {
  id: string;
  subjectName: string;
  candidateName: string;
  reason: string;
};

export function ReconSuggestionsSection({
  pending,
  selected,
  canManage,
  selectedNormalCount,
  selectedAliasCount,
  selectedConflictCount,
  blockedNotice,
  onToggle,
  onDismissBlocked,
  onDecide,
}: {
  pending: SuggestionRow[];
  selected: Set<string>;
  canManage: boolean;
  selectedNormalCount: number;
  selectedAliasCount: number;
  selectedConflictCount: number;
  blockedNotice: BlockedNoticeItem[];
  onToggle: (id: string, on: boolean) => void;
  onDismissBlocked: () => void;
  onDecide: (kind: "confirm" | "confirm_alias" | "reject") => void;
}) {
  const { can } = usePermissions();
  const allowedManage = canManage && can("techprojects.reconciliation.manage.workspace");
  return (
    <section className="space-y-3">
      <SectionHeader
        title="Sugestões para revisão"
        description="Mesmo nome ou e-mail repetido nunca vincula sozinho. Escolha um candidato por registro; contas duplicadas da mesma pessoa exigem confirmação explícita com justificativa."
      />
      {blockedNotice.length > 0 ? (
        <div
          role="status"
          className="space-y-2 rounded-lg border border-status-onhold/30 bg-status-onhold/10 p-3 text-sm"
        >
          <div className="flex items-start justify-between gap-2">
            <p className="font-medium text-text-primary">
              {blockedNotice.length}{" "}
              {blockedNotice.length === 1
                ? "sugestão ficou bloqueada e continua selecionada:"
                : "sugestões ficaram bloqueadas e continuam selecionadas:"}
            </p>
            <Button size="sm" variant="ghost" onClick={onDismissBlocked}>
              Fechar
            </Button>
          </div>
          <ul className="space-y-1 text-xs text-text-secondary">
            {blockedNotice.map((b) => (
              <li key={b.id}>
                <span className="font-medium text-text-primary">{b.subjectName}</span> →{" "}
                {b.candidateName}: {b.reason}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {selected.size > 0 && allowedManage ? (
        <div
          className="flex flex-wrap items-center gap-2"
          role="region"
          aria-label="Ações nas sugestões"
        >
          {selectedNormalCount > 0 || selectedAliasCount === 0 ? (
            <Button
              size="sm"
              disabled={selectedConflictCount > 0}
              onClick={() => onDecide("confirm")}
            >
              Confirmar {selected.size}
            </Button>
          ) : null}
          {selectedAliasCount > 0 ? (
            <Button
              size="sm"
              variant={selectedNormalCount === 0 ? "default" : "secondary"}
              disabled={selectedConflictCount > 0}
              onClick={() => onDecide("confirm_alias")}
            >
              Confirmar como outra conta da mesma pessoa ({selected.size})
            </Button>
          ) : null}
          <Button size="sm" variant="outline" onClick={() => onDecide("reject")}>
            Recusar {selected.size}
          </Button>
          {selectedConflictCount > 0 ? (
            <span className="text-xs text-status-closed">
              Há conta já ligada a outra pessoa na seleção; desvincule antes ou recuse.
            </span>
          ) : null}
        </div>
      ) : null}
      {pending.length === 0 ? (
        <EmptyState
          compact
          title="Nenhuma sugestão pendente"
          description="Aplique os vínculos exatos para gerar sugestões."
        />
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-8" />
              <TableHead>Tipo</TableHead>
              <TableHead>Registro</TableHead>
              <TableHead>Candidato</TableHead>
              <TableHead>Critério</TableHead>
              <TableHead>Fonte</TableHead>
              <TableHead>Situação</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {pending.map((s) => (
              <TableRow key={s.id}>
                <TableCell>
                  <Checkbox
                    aria-label={`Selecionar sugestão para ${s.subjectName ?? "registro"}`}
                    disabled={!allowedManage}
                    checked={selected.has(s.id)}
                    onCheckedChange={(c) => onToggle(s.id, Boolean(c))}
                  />
                </TableCell>
                <TableCell>{s.kind === "person" ? "Pessoa" : "Empresa"}</TableCell>
                <TableCell className="max-w-48 truncate">{s.subjectName ?? "Sem nome"}</TableCell>
                <TableCell className="max-w-48 truncate">{s.candidateName ?? "Sem nome"}</TableCell>
                <TableCell>{CRITERION_LABEL[s.criterion] ?? s.criterion}</TableCell>
                <TableCell>
                  {s.provider === "erp"
                    ? "Cadastro"
                    : (PROVIDER_LABEL[s.provider as ReconProvider] ?? s.provider)}
                </TableCell>
                <TableCell className="min-w-56">
                  {s.subjectOtherPerson ? (
                    <div className="space-y-0.5">
                      <StatusBadge status="closed" label="Conta já ligada a outra pessoa" />
                      <p className="text-xs text-text-secondary">
                        Ligada a {s.subjectOtherPerson.name ?? "outra pessoa"}. Desvincule antes ou
                        recuse.
                      </p>
                    </div>
                  ) : s.aliasOfUser ? (
                    <div className="space-y-0.5">
                      <StatusBadge status="onhold" label="Pessoa já ligada a outra conta" />
                      <p className="text-xs text-text-secondary">
                        {formatAliasSummary(s.aliasOfUser)}
                        {s.unlinkedEntries > 0
                          ? ` · ${s.unlinkedEntries.toLocaleString("pt-BR")} sem pessoa nesta conta`
                          : ""}
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-0.5">
                      <StatusBadge status="open" label="Pronta" />
                      {s.kind === "person" && s.unlinkedEntries > 0 ? (
                        <p className="text-xs text-text-secondary">
                          {s.unlinkedEntries.toLocaleString("pt-BR")} apontamentos sem pessoa
                        </p>
                      ) : null}
                    </div>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </section>
  );
}
