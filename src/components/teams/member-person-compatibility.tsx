import type { ReactNode } from "react";

/** Legacy member administrators may submit an invite without reading HR identities.
 * The server still checks the workspace policy before creating an account or sending mail.
 */
export function MemberInviteIdentityBoundary({
  allowed,
  legacyAllowed,
  isError,
  ready,
  children,
}: {
  allowed: boolean;
  legacyAllowed: boolean;
  isError: boolean;
  ready: boolean;
  children: ReactNode;
}) {
  if (legacyAllowed)
    return (
      <p className="text-sm text-muted-foreground">
        Regras de identidade serão verificadas antes do envio. Se o workspace exigir uma Pessoa, o
        convite precisará de revisão por um administrador com acesso aos vínculos.
      </p>
    );
  if (!allowed) return <p role="alert">Configuração de identidade indisponível para seu acesso.</p>;
  if (isError)
    return (
      <p role="alert">
        Não foi possível consultar a regra de vinculação. Tente novamente antes de convidar.
      </p>
    );
  if (!ready) return <p role="status">Conferindo a regra de identidade deste workspace…</p>;
  return children;
}

export function MemberLegacyAccountsBoundary({
  policyRequired,
  children,
}: {
  policyRequired: boolean | undefined;
  children: ReactNode;
}) {
  if (policyRequired === true)
    return (
      <p className="text-sm text-muted-foreground">
        Para adicionar colaboradores neste workspace, use “Convidar usuário” e confira a Pessoa no
        TechPeople. Usuários externos e contas técnicas exigem uma exceção justificada.
      </p>
    );
  return children;
}
