import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { usePermissions } from "@/lib/access-control/use-permissions";
import { STANDALONE_ENTRY_PERMISSIONS } from "@/lib/sales/standalone-entry";

export function ContractEntryReasonField({
  id,
  value,
  onChange,
  allowed,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  allowed: boolean;
}) {
  const permissions = usePermissions();
  const permitted = allowed && permissions.can(STANDALONE_ENTRY_PERMISSIONS.contract);
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>Motivo da criação sem proposta e minuta *</Label>
      <Textarea
        id={id}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        minLength={10}
        maxLength={2000}
        rows={3}
        aria-describedby={`${id}-help`}
      />
      <p id={`${id}-help`} className="text-xs text-muted-foreground">
        Registre pelo menos 10 caracteres. O motivo fica no histórico interno; o contrato continua
        sujeito às aprovações, ao aceite e à assinatura próprios.
      </p>
      {!permitted && (
        <p role="alert" className="text-sm text-destructive">
          Sua conta não tem permissão para criar contrato de venda sem proposta e minuta.
        </p>
      )}
    </div>
  );
}
