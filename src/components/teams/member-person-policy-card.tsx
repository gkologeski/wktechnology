import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { MEMBER_PERSON_MANAGE, setMemberPersonPolicy } from "@/lib/people/member-links.functions";
import { useMemberPersonContext } from "./member-person-link-dialog";

export function MemberPersonPolicyCard({ embedded = false }: { embedded?: boolean } = {}) {
  const access = useMemberPersonContext({}, true, "policy");
  if (!access.allowed) return null;
  const context = access.current;
  const body = access.q.isError ? (
    <div role="alert" className="space-y-2">
      <p>Não foi possível consultar a regra de vinculação.</p>
      <Button variant="outline" size="sm" onClick={() => void access.q.refetch()}>
        Tentar novamente
      </Button>
    </div>
  ) : !context ? (
    <p role="status" className="text-sm text-muted-foreground">
      Conferindo regra do workspace…
    </p>
  ) : typeof context.policyRequired !== "boolean" ? (
    <p role="alert">Regra indisponível. Atualize antes de configurar a obrigatoriedade.</p>
  ) : (
    <PolicyForm
      key={`${access.identity}:${context.policyRevision}`}
      onRefresh={() => void access.q.refetch()}
      required={context.policyRequired}
      revision={context.policyRevision}
      pending={
        context.links.filter(
          (row) =>
            row.memberStatus === "active" &&
            row.identityKind === "collaborator" &&
            row.linkStatus !== "linked",
        ).length
      }
      editable={
        context.canManage &&
        access.p.can(MEMBER_PERSON_MANAGE) &&
        access.p.can("system.members.manage.workspace") &&
        !access.readOnly
      }
    />
  );

  if (embedded) {
    return (
      <div className="space-y-2 rounded-md border border-border-subtle bg-surface-1 p-3">
        <p className="text-xs text-muted-foreground">
          Regra deste workspace para novos colaboradores e reativações. Membros atuais continuam
          ativos enquanto os vínculos pendentes são regularizados.
        </p>
        {body}
      </div>
    );
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Pessoa e acesso ao TechERP</CardTitle>
        <CardDescription>
          Regra deste workspace para novos colaboradores e reativações. Membros atuais continuam
          ativos enquanto os vínculos pendentes são regularizados.
        </CardDescription>
      </CardHeader>
      <CardContent>{body}</CardContent>
    </Card>
  );
}

function PolicyForm({
  required,
  revision,
  pending,
  editable,
  onRefresh,
}: {
  onRefresh: () => void;
  required: boolean;
  revision: number;
  pending: number;
  editable: boolean;
}) {
  const [next, setNext] = useState(required),
    [reason, setReason] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const save = useServerFn(setMemberPersonPolicy),
    qc = useQueryClient();
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const commit = async () => {
    if (!editable || busy || next === required || reason.trim().length < 10) return;
    setBusy(true);
    setError("");
    try {
      await save({ data: { required: next, revision, reason: reason.trim() } });
      if (!alive.current) return;
      toast.success("Regra de vinculação atualizada neste workspace.");
      void qc.invalidateQueries({ queryKey: ["member-person-links"] });
    } catch (cause) {
      if (alive.current)
        setError(
          cause instanceof Error
            ? cause.message
            : "Não foi possível salvar a regra. Atualize e confira a revisão vigente.",
        );
    } finally {
      if (alive.current) setBusy(false);
    }
  };
  return (
    <div className="space-y-3">
      <div className="flex items-start gap-2">
        <Checkbox
          id="member-person-policy-required"
          checked={next}
          disabled={!editable || busy}
          onCheckedChange={(value) => setNext(value === true)}
        />
        <Label htmlFor="member-person-policy-required">
          Exigir Pessoa no TechPeople para novos colaboradores e reativações
        </Label>
      </div>
      <p className="text-sm text-muted-foreground">
        {pending} colaborador(es) ativo(s) com vínculo pendente ou que requer conferência. A regra
        não desativa essas contas automaticamente. Usuários externos e contas técnicas exigem
        classificação e justificativa explícitas.
      </p>
      {next !== required && editable && (
        <div className="space-y-2">
          <Label htmlFor="member-person-policy-reason">Justificativa da alteração da regra</Label>
          <Textarea
            id="member-person-policy-reason"
            value={reason}
            maxLength={2000}
            disabled={busy}
            onChange={(event) => setReason(event.target.value)}
          />
          <Button onClick={() => void commit()} disabled={busy || reason.trim().length < 10}>
            Salvar regra deste workspace
          </Button>
        </div>
      )}
      {error && (
        <div role="alert" className="space-y-2 text-sm text-destructive">
          <p>{error}</p>
          <Button type="button" variant="outline" onClick={onRefresh}>
            Atualizar regra e conferir
          </Button>
        </div>
      )}
    </div>
  );
}
