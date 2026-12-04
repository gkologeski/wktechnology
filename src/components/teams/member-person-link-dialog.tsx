import { PEOPLE_STATUS_LABELS, type PeopleStatus } from "@/lib/people/people.functions";
import { useEffect, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { useAuth } from "@/lib/auth";
import { usePermissions } from "@/lib/access-control/use-permissions";
import { readViewAs } from "@/lib/view-as-client";
import {
  getMemberPersonContext,
  setMemberPersonLink,
  MEMBER_PERSON_VIEW,
  MEMBER_PERSON_MANAGE,
  type MemberIdentityKind,
  type MemberPersonContext,
} from "@/lib/people/member-links.functions";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { SearchCreateField } from "@/components/ui/search-create-field";
import { ChevronDown, ChevronRight } from "lucide-react";
import { MemberPersonPolicyCard } from "./member-person-policy-card";

export const MEMBER_KIND_LABELS: Record<MemberIdentityKind, string> = {
  collaborator: "Colaborador",
  external: "Usuário externo",
  technical: "Conta técnica",
};

/** Identity-bound reads never expose a previous actor's cached HR association. */
export function useMemberPersonContext(
  input: { memberId?: string; personId?: string; search?: string },
  enabled = true,
  scope = "context",
) {
  const p = usePermissions();
  const { user } = useAuth();
  const view = readViewAs();
  const identity = JSON.stringify([
    user?.id,
    p.workspaceId,
    [...p.permissions].sort(),
    view?.viewId,
    view?.mode,
    view?.readOnly,
    view?.expiresAt,
  ]);
  const allowed =
    enabled && !!user && !!p.workspaceId && !p.isLoading && !p.isError && p.can(MEMBER_PERSON_VIEW);
  const get = useServerFn(getMemberPersonContext);
  const q = useQuery({
    queryKey: ["member-person-links", identity, scope, input],
    queryFn: () => get({ data: input }),
    enabled: allowed,
    retry: false,
    staleTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
  });
  const current =
    allowed && q.isFetchedAfterMount && !q.isFetching && !q.isError ? q.data : undefined;
  return {
    p,
    identity,
    allowed,
    current,
    q,
    sessionReady: !!user && !!p.workspaceId && !p.isLoading && !p.isError,
    readOnly: !!view?.readOnly || view?.mode === "role",
  };
}

export function MemberPersonLinkDialog({
  open,
  memberId,
  personId,
  showPolicy = false,
  onClose,
  onSaved,
}: {
  open: boolean;
  memberId?: string;
  personId?: string;
  showPolicy?: boolean;
  onClose: () => void;
  onSaved?: () => void | Promise<void>;
}) {
  const access = useMemberPersonContext({ memberId, personId }, open);
  const [policyExpanded, setPolicyExpanded] = useState(false);
  const key = `${access.identity}:${memberId ?? ""}:${personId ?? ""}`;
  useEffect(() => {
    if (!open) setPolicyExpanded(false);
  }, [open]);
  return (
    <Dialog
      open={open}
      onOpenChange={(value) => {
        if (!value) onClose();
      }}
    >
      <DialogContent className="max-w-xl max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Pessoa e acesso ao TechERP</DialogTitle>
          <DialogDescription>
            Vincule o cadastro existente. Esta ação não ativa a conta nem altera cargos e
            permissões.
          </DialogDescription>
        </DialogHeader>
        {!access.allowed ? (
          <p role="alert">Vínculo indisponível para seu acesso.</p>
        ) : access.q.isError ? (
          <div role="alert" className="space-y-2">
            <p>Não foi possível consultar o vínculo. Nenhuma alteração foi feita.</p>
            <Button variant="outline" onClick={() => void access.q.refetch()}>
              Tentar novamente
            </Button>
          </div>
        ) : !access.current ? (
          <p role="status">Conferindo vínculo e permissões…</p>
        ) : (
          <MemberPersonLinkForm
            key={key}
            context={access.current}
            identity={access.identity}
            memberId={memberId}
            personId={personId}
            readOnly={
              access.readOnly ||
              !access.p.can(MEMBER_PERSON_MANAGE) ||
              !access.p.can("system.members.manage.workspace")
            }
            onClose={onClose}
            onSaved={onSaved}
          />
        )}
        {showPolicy && access.allowed && (
          <div className="border-t border-border-subtle pt-3 space-y-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-auto px-0 py-1 text-xs font-medium text-muted-foreground hover:text-foreground"
              aria-expanded={policyExpanded}
              onClick={() => setPolicyExpanded((prev) => !prev)}
            >
              {policyExpanded ? (
                <ChevronDown className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <ChevronRight className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
              )}
              Regra de vinculação do workspace
            </Button>
            {policyExpanded && <MemberPersonPolicyCard embedded />}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function MemberPersonLinkForm({
  context,
  identity,
  memberId: fixedMember,
  personId: fixedPerson,
  readOnly,
  onClose,
  onSaved,
}: {
  context: MemberPersonContext;
  identity: string;
  memberId?: string;
  personId?: string;
  readOnly: boolean;
  onClose: () => void;
  onSaved?: () => void | Promise<void>;
}) {
  const [memberId, setMemberId] = useState(fixedMember ?? context.links[0]?.memberId ?? "");
  const [memberSearch, setMemberSearch] = useState("");
  const [memberSearchDirty, setMemberSearchDirty] = useState(false);
  const [memberDebounced, setMemberDebounced] = useState("");
  const [personSearch, setPersonSearch] = useState("");
  const [personId, setPersonId] = useState<string | null>(
    fixedPerson ?? context.links.find((row) => row.memberId === memberId)?.person?.id ?? null,
  );
  const [personLabel, setPersonLabel] = useState(
    context.people.find((row) => row.id === fixedPerson)?.label ??
      context.links.find((row) => row.memberId === memberId)?.person?.label ??
      "",
  );
  const [kind, setKind] = useState<MemberIdentityKind>(
    context.links.find((row) => row.memberId === memberId)?.identityKind ?? "collaborator",
  );
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [personDebounced, setPersonDebounced] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setMemberDebounced(memberSearch.trim()), 250);
    return () => clearTimeout(timer);
  }, [memberSearch]);
  useEffect(() => {
    const timer = setTimeout(() => setPersonDebounced(personSearch.trim()), 250);
    return () => clearTimeout(timer);
  }, [personSearch]);
  const details = useMemberPersonContext(
    { memberId: memberId || undefined, personId: fixedPerson },
    !!memberId || !!fixedPerson,
    "editor",
  );
  const live = details.current;
  const link = live?.links.find((row) => row.memberId === memberId);
  const unavailable = link?.linkStatus === "unavailable" || link?.linkStatus === "ambiguous";
  const currentMember = details.identity === identity && !unavailable ? link : undefined;
  const accountCandidates = useMemberPersonContext(
    {
      memberId: memberId || undefined,
      personId: fixedPerson,
      search: memberDebounced,
    },
    !fixedMember,
    "member-options",
  );
  const memberOptions =
    accountCandidates.identity === identity && accountCandidates.current
      ? accountCandidates.current.members.filter((row) => row.id !== memberId || !!currentMember)
      : [];
  // The authorized current association may be outside the first picker page.
  // Project it from the fresh identity-bound read, never from an old draft/cache.
  const accountOptions =
    !memberSearchDirty &&
    currentMember &&
    !memberOptions.some((row) => row.id === currentMember.memberId)
      ? [
          {
            id: currentMember.memberId,
            label: currentMember.memberName,
            status: currentMember.memberStatus,
          },
          ...memberOptions,
        ]
      : memberOptions;
  const memberSearchPending = memberSearchDirty && memberSearch.trim() !== memberDebounced;
  const canManage =
    !readOnly &&
    !memberSearchDirty &&
    !!live?.canManage &&
    !!link &&
    !unavailable &&
    details.identity === identity;
  const candidates = useMemberPersonContext(
    { memberId: memberId || undefined, search: personDebounced },
    canManage && kind === "collaborator" && !fixedPerson,
    "person-options",
  );
  const expected = useRef<{ memberId: string; revision: number; personId: string | null } | null>(
    null,
  );
  if (link && (!expected.current || expected.current.memberId !== memberId))
    expected.current = { memberId, revision: link.revision, personId: link.person?.id ?? null };
  const changed =
    !!link &&
    !!expected.current &&
    (link.revision !== expected.current.revision ||
      (link.person?.id ?? null) !== expected.current.personId);
  const save = useServerFn(setMemberPersonLink);
  const qc = useQueryClient();
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const changeMember = (id: string) => {
    const selected = context.links.find((row) => row.memberId === id);
    setMemberSearch("");
    setMemberDebounced("");
    setMemberSearchDirty(false);
    setMemberId(id);
    setKind(fixedPerson ? "collaborator" : (selected?.identityKind ?? "collaborator"));
    expected.current = null;
    if (!fixedPerson) {
      setPersonId(selected?.person?.id ?? null);
      setPersonLabel(selected?.person?.label ?? "");
    }
    setReason("");
    setError("");
  };
  const commit = async () => {
    if (
      !canManage ||
      !memberId ||
      !link ||
      !expected.current ||
      changed ||
      busy ||
      reason.trim().length < 10 ||
      (kind === "collaborator" && !personId)
    )
      return;
    setBusy(true);
    setError("");
    try {
      await save({
        data: {
          memberId,
          personId: kind === "collaborator" ? personId : null,
          kind,
          reason: reason.trim(),
          expectedPerson: expected.current.personId,
          revision: expected.current.revision,
        },
      });
      if (!alive.current) return;
      toast.success("Vínculo atualizado. Acesso e permissões foram preservados.");
      onClose();
      void qc.invalidateQueries({ queryKey: ["member-person-links"] });
      void onSaved?.();
    } catch (cause) {
      if (alive.current)
        setError(
          cause instanceof Error
            ? cause.message
            : "Não foi possível salvar o vínculo. Atualize e confira a versão atual.",
        );
    } finally {
      if (alive.current) setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      {fixedMember ? (
        <div className="rounded-md border border-border-subtle bg-surface-1 px-3 py-2.5 space-y-1 text-sm">
          <p>
            <span className="text-muted-foreground">Conta:</span>{" "}
            <strong className="font-medium">
              {link?.memberName ??
                context.links.find((row) => row.memberId === fixedMember)?.memberName ??
                "Conferindo…"}
            </strong>
          </p>
          {link?.person && !unavailable && (
            <p className="text-xs text-muted-foreground">
              Pessoa vinculada:{" "}
              <Link
                to="/people/$id"
                params={{ id: link.person.id }}
                className="font-medium text-primary hover:underline underline-offset-2"
              >
                {link.person.label}
              </Link>
            </p>
          )}
        </div>
      ) : (
        <div className="space-y-1.5">
          <Label htmlFor="member-person-account">Membro do workspace</Label>
          <SearchCreateField
            id="member-person-account"
            label="Membro do workspace"
            text={
              memberSearchDirty
                ? memberSearch
                : currentMember
                  ? `${currentMember.memberName}${currentMember.memberStatus === "inactive" ? " · Inativo" : ""}`
                  : ""
            }
            selectedId={!memberSearchDirty && currentMember ? memberId : null}
            options={(memberSearchPending ? [] : accountOptions).map((row) => ({
              id: row.id,
              label: row.label,
              hint: row.status === "inactive" ? "Conta inativa" : null,
            }))}
            loading={memberSearchPending || accountCandidates.q.isFetching}
            searched={!!accountCandidates.current}
            error={accountCandidates.q.isError ? "Não foi possível buscar membros." : null}
            disabled={busy || readOnly || !live || details.identity !== identity}
            onTextChange={(value) => {
              setMemberSearch(value);
              setMemberSearchDirty(true);
              setError("");
            }}
            onPick={(row) => changeMember(row.id)}
            onClear={() => {
              setMemberSearch("");
              setMemberDebounced("");
              setMemberSearchDirty(true);
              setError("");
            }}
            onRetry={() => void accountCandidates.q.refetch()}
          />
          <p className="text-xs text-muted-foreground">
            Digite parte do nome para localizar qualquer membro do workspace. A lista inicial traz
            até 200 contas.
          </p>
        </div>
      )}
      {details.q.isError ? (
        <div role="alert" className="space-y-2">
          <p>Não foi possível conferir a versão do vínculo.</p>
          <Button variant="outline" onClick={() => void details.q.refetch()}>
            Tentar novamente
          </Button>
        </div>
      ) : !live ? (
        <p role="status">Conferindo a conta selecionada…</p>
      ) : memberSearchDirty ? (
        <p role="status" className="text-sm text-muted-foreground">
          Selecione uma conta da lista para conferir e alterar o vínculo.
        </p>
      ) : memberId && !link ? (
        <p role="alert">Conta indisponível neste workspace.</p>
      ) : unavailable ? (
        <p role="alert">
          O cadastro associado está indisponível para seu acesso ou possui vínculos ambíguos.
          Solicite a revisão de um administrador autorizado.
        </p>
      ) : (
        <>
          <div className="space-y-1.5">
            <Label htmlFor="member-person-kind">Tipo de usuário</Label>
            <Select
              value={kind}
              onValueChange={(value) => setKind(value as MemberIdentityKind)}
              disabled={busy || !canManage || !!fixedPerson}
            >
              <SelectTrigger id="member-person-kind">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {Object.entries(MEMBER_KIND_LABELS).map(([value, label]) => (
                  <SelectItem key={value} value={value}>
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {kind === "collaborator" ? (
            <div className="space-y-2">
              <Label htmlFor="member-person-person">Pessoa no TechPeople</Label>
              {fixedPerson ? (
                <p className="text-sm">
                  {personLabel ||
                    live.people.find((row) => row.id === fixedPerson)?.label ||
                    "Pessoa desta ficha"}
                </p>
              ) : (
                <SearchCreateField
                  id="member-person-person"
                  label="Pessoa"
                  text={personId ? personLabel : personSearch}
                  selectedId={personId}
                  options={(candidates.current?.people ?? []).map((row) => ({
                    id: row.id,
                    label: row.label,
                    hint:
                      PEOPLE_STATUS_LABELS[row.status as PeopleStatus] ?? "Situação não informada",
                  }))}
                  loading={candidates.q.isFetching}
                  searched={!!candidates.current}
                  error={candidates.q.isError ? "Não foi possível buscar pessoas." : null}
                  disabled={busy || !canManage}
                  onTextChange={(value) => {
                    setPersonSearch(value);
                    setPersonId(null);
                    setPersonLabel("");
                  }}
                  onPick={(row) => {
                    setPersonId(row.id);
                    setPersonLabel(row.label);
                    setPersonSearch("");
                  }}
                  onClear={() => {
                    setPersonId(null);
                    setPersonLabel("");
                    setPersonSearch("");
                  }}
                  onRetry={() => void candidates.q.refetch()}
                />
              )}
              {!fixedPerson &&
                canManage &&
                details.p.canAny([
                  "techpeople.people.create.workspace",
                  "techpeople.people.create.own",
                ]) && (
                  <Button asChild variant="link" className="px-0">
                    <Link
                      to="/people"
                      search={{ view: "table", create: true, memberLinkUserId: memberId }}
                    >
                      Cadastrar pessoa pelo formulário do TechPeople
                    </Link>
                  </Button>
                )}
              <p className="text-xs text-muted-foreground">
                Selecione explicitamente a pessoa. Nome ou e-mail semelhante não cria vínculo
                automático.
              </p>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">
              Exceção ao cadastro de colaborador. Registre a finalidade desta conta e a
              justificativa.{" "}
              {link?.person
                ? "Ao salvar, o vínculo com a pessoa será removido; o cadastro e seu histórico serão preservados."
                : ""}
            </p>
          )}
          {link?.exceptionReason && (
            <p className="text-xs text-muted-foreground">
              Justificativa atual: {link.exceptionReason}
            </p>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="member-person-reason">Justificativa da alteração</Label>
            <Textarea
              id="member-person-reason"
              value={reason}
              maxLength={2000}
              disabled={busy || !canManage}
              onChange={(event) => setReason(event.target.value)}
              placeholder="Explique a vinculação ou a finalidade da exceção (mínimo 10 caracteres)."
            />
          </div>
          {!canManage && (
            <p className="text-sm text-muted-foreground">
              Consulta disponível. Gerenciar este vínculo exige as permissões de membros e de
              atualização da pessoa.
            </p>
          )}
        </>
      )}
      {changed && (
        <p role="alert" className="text-sm">
          O vínculo foi alterado desde a abertura. Feche e reabra este diálogo para conferir a nova
          versão antes de salvar.
        </p>
      )}
      {error && (
        <div role="alert" className="space-y-2 text-sm text-destructive">
          <p>{error}</p>
          <Button type="button" variant="outline" onClick={() => void details.q.refetch()}>
            Atualizar vínculo e conferir
          </Button>
        </div>
      )}
      <DialogFooter>
        <Button variant="ghost" onClick={onClose} disabled={busy}>
          Fechar
        </Button>
        <Button
          onClick={() => void commit()}
          disabled={
            busy ||
            !canManage ||
            !link ||
            changed ||
            reason.trim().length < 10 ||
            (kind === "collaborator" && !personId)
          }
        >
          Salvar vínculo
        </Button>
      </DialogFooter>
    </div>
  );
}
