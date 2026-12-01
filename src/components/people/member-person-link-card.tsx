import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { MEMBER_PERSON_MANAGE } from "@/lib/people/member-links.functions";
import {
  MemberPersonLinkDialog,
  useMemberPersonContext,
} from "@/components/teams/member-person-link-dialog";

export function MemberPersonLinkCard({ personId }: { personId: string }) {
  const [openIdentity, setOpenIdentity] = useState<string | null>(null);
  const access = useMemberPersonContext({ personId }, true, "person-card");
  const open = openIdentity === access.identity;
  if (!access.allowed) return null;
  const rows = access.current?.links ?? [];
  const editable =
    access.current?.canManage &&
    access.p.can(MEMBER_PERSON_MANAGE) &&
    access.p.can("system.members.manage.workspace") &&
    !access.readOnly &&
    !rows.some((row) => row.linkStatus === "unavailable" || row.linkStatus === "ambiguous");
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Acesso ao TechERP</CardTitle>
        <CardDescription>
          Identidade da conta no workspace. O cadastro de pessoa e o acesso ao sistema têm situações
          independentes.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {access.q.isError ? (
          <div role="alert" className="space-y-2">
            <p>Não foi possível consultar a conta vinculada.</p>
            <Button variant="outline" size="sm" onClick={() => void access.q.refetch()}>
              Tentar novamente
            </Button>
          </div>
        ) : !access.current ? (
          <p role="status" className="text-sm text-muted-foreground">
            Conferindo vínculo…
          </p>
        ) : rows.length ? (
          rows.map((row) => (
            <div
              key={row.memberId}
              className="flex flex-wrap items-center justify-between gap-2 text-sm"
            >
              <div>
                <p className="font-medium">
                  {row.linkStatus === "unavailable" || row.linkStatus === "ambiguous"
                    ? "Vínculo indisponível para seu acesso ou que requer conferência"
                    : row.memberName}
                </p>
                <Badge variant="outline">
                  {row.memberStatus === "inactive" ? "Acesso inativo" : "Membro ativo"}
                </Badge>
              </div>
              {row.linkStatus === "linked" &&
                access.p.canAny([
                  "system.members.manage.workspace",
                  "system.members.view.workspace",
                ]) && (
                  <Button asChild variant="link" size="sm">
                    <Link to="/settings/teams" search={{ memberLinkUserId: row.memberId }}>
                      Consultar membro
                    </Link>
                  </Button>
                )}
            </div>
          ))
        ) : (
          <p className="text-sm text-muted-foreground">
            Esta pessoa ainda não tem conta vinculada. Criar ou vincular uma conta não ocorre
            automaticamente.
          </p>
        )}
        {editable && (
          <Button variant="outline" size="sm" onClick={() => setOpenIdentity(access.identity)}>
            Gerenciar vínculo da conta
          </Button>
        )}
        {open && (
          <MemberPersonLinkDialog
            key={`${access.identity}:${personId}`}
            open
            personId={personId}
            onClose={() => setOpenIdentity(null)}
          />
        )}
      </CardContent>
    </Card>
  );
}
