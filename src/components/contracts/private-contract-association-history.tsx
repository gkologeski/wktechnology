import { Link } from "@tanstack/react-router";
import { formatDateTime } from "@/lib/crm";
import type { ContractCandidate } from "@/lib/services/contract-association";

export function PrivateContractAssociationHistory({
  association,
}: {
  association: {
    contract: ContractCandidate | null;
    actorName: string | null;
    createdAt: string;
    reason: string;
    service?: { id: string; name: string } | null;
  };
}) {
  if (!association.contract)
    return (
      <p className="text-sm text-muted-foreground">
        Vínculo registrado. O contrato não está disponível para consulta nesta conta.
      </p>
    );
  return (
    <div className="space-y-2 text-sm">
      <Link
        to="/contracts/$id"
        params={{ id: association.contract.id }}
        className="font-medium text-primary hover:underline"
      >
        {association.contract.label}
      </Link>
      {association.service && (
        <p>
          <span className="text-muted-foreground">Serviço: </span>
          <Link
            to="/services/$id"
            params={{ id: association.service.id }}
            className="text-primary hover:underline"
          >
            {association.service.name}
          </Link>
        </p>
      )}
      <p className="text-xs text-muted-foreground">
        Registrado por {association.actorName?.trim() || "Usuário não disponível"} em{" "}
        {formatDateTime(association.createdAt)}.
      </p>
      <p className="whitespace-pre-wrap text-muted-foreground">{association.reason}</p>
      <p className="text-xs text-muted-foreground">
        Vínculo interno posterior. Os documentos originais e suas assinaturas permanecem
        preservados.
      </p>
    </div>
  );
}
