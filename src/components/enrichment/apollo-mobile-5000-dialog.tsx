import { useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { usePermissions } from "@/lib/access-control/use-permissions";
import {
  canTestApolloMobileConnection,
  previewApolloMobileCampaign,
  runApolloMobileCampaign,
  testApolloMobileConnection,
} from "@/lib/integrations/apollo-mobile-5000.functions";
import {
  MOBILE_PILOT_ATTEMPT_LIMIT,
  MOBILE_PILOT_CREDIT_LIMIT,
  MOBILE_CREDIT_PER_REQUEST,
} from "@/lib/integrations/apollo-mobile-5000";

const HEALTH_MESSAGES = {
  authenticated: "Autenticação OK. Isso não confirma acesso ao enriquecimento de celulares.",
  denied: "A autenticação na conexão Apollo foi recusada.",
  timeout: "O tempo para testar a conexão Apollo se esgotou.",
  connection_error: "Não foi possível estabelecer conexão com o Apollo.",
  unexpected_response: "A conexão respondeu, mas não confirmou a autenticação do Apollo.",
  rate_limited: "A conexão atingiu um limite de chamadas. Tente mais tarde.",
  not_configured: "A conexão Apollo ainda não está configurada no TechERP.",
  forbidden: "O diagnóstico é restrito aos administradores do workspace autorizado.",
};

export function ApolloMobileCampaignDialog() {
  const { canAny } = usePermissions();
  const permitted = canAny(
    ["own", "team", "workspace"].map((scope) => `techsales.prospecting_enrichment.manage.${scope}`),
  );
  const preview = useServerFn(previewApolloMobileCampaign);
  const execute = useServerFn(runApolloMobileCampaign);
  const loadConnectionPermission = useServerFn(canTestApolloMobileConnection);
  const checkConnection = useServerFn(testApolloMobileConnection);
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [running, setRunning] = useState(false);
  const [testing, setTesting] = useState(false);
  const [canDiagnose, setCanDiagnose] = useState(false);
  const [healthMessage, setHealthMessage] = useState("");
  const [state, setState] = useState<Awaited<ReturnType<typeof preview>> | null>(null);
  const [notice, setNotice] = useState("");
  const [progress, setProgress] = useState("");
  const stop = useRef(false);
  if (!permitted) return null;
  const load = async () => {
    setRunning(true);
    setNotice("");
    setProgress("");
    setState(null);
    try {
      setState(await preview());
    } catch {
      setNotice("A prévia não está disponível neste workspace ou para esta sessão.");
    } finally {
      setRunning(false);
    }
  };
  const testConnection = async () => {
    if (!canDiagnose || testing) return;
    setTesting(true);
    setHealthMessage("");
    try {
      setHealthMessage(HEALTH_MESSAGES[await checkConnection()]);
    } catch {
      setHealthMessage("Não foi possível concluir o diagnóstico da conexão.");
    } finally {
      setTesting(false);
    }
  };
  const run = async (mode: "dispatch" | "reconcile") => {
    if (!state || running || testing) return;
    const ids = mode === "dispatch" ? state.candidateIds : state.pendingIds;
    stop.current = false;
    setRunning(true);
    setNotice("");
    try {
      let done = 0;
      for (const id of ids) {
        if (stop.current) break;
        await execute({ data: { id, mode, confirm: true } });
        done++;
        setProgress(`${done} / ${ids.length} verificados`);
      }
      setNotice(
        stop.current ? "Pausado. A próxima prévia retoma o trabalho restante." : "Etapa concluída.",
      );
    } catch {
      setNotice("Etapa interrompida. Consultas já reservadas não são repetidas. Confira a prévia.");
    } finally {
      setState(null);
      try {
        setState(await preview());
      } catch {
        setNotice("Não foi possível atualizar a prévia. Não reinicie sem consultá-la.");
      }
      void qc.invalidateQueries({ queryKey: ["contacts"] });
      setRunning(false);
    }
  };
  const batchCount = state?.candidateIds.length ?? 0;
  return (
    <>
      <Button
        size="sm"
        variant="outline"
        onClick={() => {
          setOpen(true);
          setCanDiagnose(false);
          setHealthMessage("");
          void loadConnectionPermission().then(setCanDiagnose, () => setCanDiagnose(false));
          void load();
        }}
      >
        Celulares via Apollo
      </Button>
      <Dialog
        open={open}
        onOpenChange={(v) => {
          if (!running && !testing) setOpen(v);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Preencher celulares com Apollo</DialogTitle>
            <DialogDescription>
              Gestores de TI em empresas com 100 ou mais funcionários. Só preenche o campo Celular
              quando vazio. Não cria contatos.
            </DialogDescription>
          </DialogHeader>
          {state && (
            <div className="space-y-1 text-sm">
              <p>Candidatos visíveis ainda sem consulta: {state.eligibleCount}</p>
              {state.singleTestEnabled ? (
                <p>
                  Teste isolado: {batchCount} cadastro autorizado. O custo real desta consulta será
                  apurado no Apollo. Nenhum lote será disparado.
                </p>
              ) : (
                <p>
                  {batchCount} no próximo lote. Até{" "}
                  {(batchCount * MOBILE_CREDIT_PER_REQUEST).toLocaleString("pt-BR")} créditos
                  adicionais.
                </p>
              )}
              <p>
                {state.reservedCredits.toLocaleString("pt-BR")} de até{" "}
                {MOBILE_PILOT_CREDIT_LIMIT.toLocaleString("pt-BR")} créditos reservados pela
                estimativa padrão (não é o gasto apurado).
              </p>
              <p>
                {state.pendingIds.length} aguardando resultado · {state.updated} atualizados ·{" "}
                {state.uncertain} sem confirmação
              </p>
              <p>
                Piloto: até {MOBILE_PILOT_ATTEMPT_LIMIT} consultas no total, sem reiniciar a cota.
              </p>
              {!state.enabled && (
                <p>
                  A consulta paga está desativada até a validação da conexão e do preço do Apollo.
                </p>
              )}
              {!!state.uncertain && (
                <p>Consultas sem confirmação não serão repetidas automaticamente.</p>
              )}
            </div>
          )}
          <p role="status" className="text-sm">
            {notice || progress || (running ? "Consultando prévia local…" : "")}
          </p>
          {(testing || healthMessage) && (
            <p role="status" className="text-sm">
              {testing ? "Testando conexão Apollo…" : healthMessage}
            </p>
          )}
          <DialogFooter>
            {canDiagnose && (
              <Button variant="outline" disabled={testing} onClick={() => void testConnection()}>
                Testar conexão Apollo
              </Button>
            )}
            {running ? (
              <Button
                variant="outline"
                onClick={() => {
                  stop.current = true;
                }}
              >
                Pausar após esta consulta
              </Button>
            ) : (
              <>
                <Button variant="outline" disabled={testing} onClick={() => void load()}>
                  Atualizar prévia
                </Button>
                <Button
                  variant="outline"
                  disabled={testing || !state?.enabled || !state.pendingIds.length}
                  onClick={() => void run("reconcile")}
                >
                  Recuperar resultados (0 créditos)
                </Button>
                <Button
                  disabled={testing || !state?.enabled || !state.candidateIds.length}
                  onClick={() => void run("dispatch")}
                >
                  {state?.singleTestEnabled
                    ? "Confirmar teste único pago"
                    : "Confirmar consulta paga"}
                </Button>
              </>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
