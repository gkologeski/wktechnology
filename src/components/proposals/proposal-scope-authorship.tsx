import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { formatDateTime } from "@/lib/crm";
import type {
  ProposalTechnicalScopeReference,
  ProposalTechnicalScopeReview,
} from "@/lib/proposals/proposal-technical-scope-types";

function changeCommercialCompletion(
  reason: string | null,
  control: {
    canCompleteCommercial: boolean;
    requiresReview: boolean;
    disabled: boolean;
    onCompletionChange?: (reason: string | null) => void;
  },
) {
  if (!control.canCompleteCommercial || !control.requiresReview || control.disabled) return;
  control.onCompletionChange?.(reason);
}

/** Internal provenance only. The canonical customer document never renders this panel. */
export function ProposalScopeAuthorship({
  review,
  selectedReference,
  changedFields,
  requiresReview,
  canCompleteCommercial,
  completionReason,
  onCompletionChange,
  disabled,
}: {
  review?: ProposalTechnicalScopeReview | null;
  selectedReference?: ProposalTechnicalScopeReference | null;
  changedFields: string[];
  requiresReview: boolean;
  canCompleteCommercial: boolean;
  completionReason: string | null;
  onCompletionChange?: (reason: string | null) => void;
  disabled: boolean;
}) {
  const completionControl = { canCompleteCommercial, requiresReview, disabled, onCompletionChange };
  return (
    <section
      aria-label="Autoria e revisão do escopo"
      className="space-y-2 rounded-md bg-muted/40 p-3 text-sm"
    >
      <p className="text-xs text-muted-foreground">Autoria e revisão do escopo</p>
      <h3 className="font-medium">
        {requiresReview
          ? "Nova revisão técnica necessária"
          : selectedReference
            ? "Resposta selecionada para o rascunho"
            : review?.state === "technical"
              ? "Contribuição da Área Técnica"
              : review
                ? "Escopo do Comercial"
                : "Autoria ainda não registrada"}
      </h3>
      {selectedReference ? (
        <p className="text-xs text-muted-foreground">
          Resposta versão {selectedReference.responseVersion}. O vínculo e a autoria serão
          conferidos pelo servidor ao salvar a proposta.
        </p>
      ) : review ? (
        <div className="space-y-1 text-xs text-muted-foreground">
          {review.sourceActorName && (
            <p>
              Contribuição da{" "}
              {review.authorKind === "technical" ? "Área Técnica" : "equipe Comercial"}:{" "}
              {review.sourceActorName}
              {review.responseVersion ? ` · resposta versão ${review.responseVersion}` : ""}.
            </p>
          )}
          {review.actorName && <p>Última alteração por {review.actorName}.</p>}
          {review.updatedAt && <p>Registro em {formatDateTime(review.updatedAt)}.</p>}
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">
          Nenhuma resposta técnica vinculada. O registro de autoria será feito ao salvar o escopo;
          não é atribuída autoria aos documentos anteriores automaticamente.
        </p>
      )}
      {requiresReview && (
        <div role="status" className="space-y-1 text-xs">
          <p>
            O conteúdo técnico mudou em relação à resposta utilizada. Salve o rascunho e solicite
            nova revisão com os prazos desta demanda. A resposta anterior permanece no histórico.
          </p>
          {!!changedFields.length && (
            <p className="text-muted-foreground">Campos alterados: {changedFields.join(", ")}.</p>
          )}
          <p className="text-muted-foreground">
            O envio ao cliente depende da nova resposta ou da conclusão explícita pelo Comercial,
            quando permitida. Valores e redação fora dos campos técnicos não substituem o escopo.
          </p>
        </div>
      )}
      {requiresReview &&
        canCompleteCommercial &&
        onCompletionChange &&
        (completionReason === null ? (
          <Button
            variant="outline"
            size="sm"
            disabled={disabled}
            onClick={() => changeCommercialCompletion("", completionControl)}
          >
            Concluir este escopo pelo Comercial
          </Button>
        ) : (
          <div className="space-y-2 pt-1">
            <Label htmlFor="proposal-commercial-scope-reason">
              Motivo da conclusão pelo Comercial
            </Label>
            <Textarea
              id="proposal-commercial-scope-reason"
              value={completionReason}
              maxLength={2000}
              rows={3}
              disabled={disabled}
              onChange={(event) =>
                changeCommercialCompletion(event.target.value, completionControl)
              }
            />
            <p className="text-xs text-muted-foreground">
              Ao salvar, a conclusão terá sua autoria comercial. A contribuição técnica anterior
              continua no histórico e não valida as alterações atuais.
            </p>
            <Button
              variant="ghost"
              size="sm"
              disabled={disabled}
              onClick={() => changeCommercialCompletion(null, completionControl)}
            >
              Manter a revisão técnica pendente
            </Button>
          </div>
        ))}
    </section>
  );
}
