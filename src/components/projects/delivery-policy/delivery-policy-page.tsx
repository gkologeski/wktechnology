// Política de entrega de negócios do workspace (somente administrador ativo).
// A criação automática de projetos em negócios ganhos foi desativada; vínculos são apenas manuais.
import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Link } from "@tanstack/react-router";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  FormSection,
  MetricCard,
  PageHeader,
  Skeletons,
  StatusBadge,
} from "@/components/techhire/ui";
import { useWorkspaceMembers } from "@/hooks/use-workspace-members";
import { usePermissions } from "@/lib/access-control/use-permissions";
import { getDeliveryPolicy, saveDeliveryPolicy } from "@/lib/projects/deal-delivery.functions";
import { formatDateTime } from "@/lib/crm";

type Origins = { user: boolean; system: boolean; workflow: boolean; import: boolean };
const NONE = "__none__";
const ORIGIN_ROWS: Array<{ key: keyof Origins; label: string; hint: string }> = [
  { key: "user", label: "Pela tela", hint: "Alguém move o negócio para uma etapa do tipo ganho." },
  {
    key: "system",
    label: "Por API e integrações",
    hint: "API pública, automações externas e gravações do sistema.",
  },
  {
    key: "workflow",
    label: "Pela ação de workflow",
    hint: "Passo “Criar ou vincular projeto de entrega”.",
  },
  {
    key: "import",
    label: "Por importação",
    hint: "Sincronização/replay de importações (ex.: HubSpot). Desligado evita criar projetos em massa.",
  },
];

export function DeliveryPolicyPage() {
  const qc = useQueryClient();
  const { can } = usePermissions();
  const canManage = can("techprojects.delivery.manage.workspace");
  const get = useServerFn(getDeliveryPolicy);
  const save = useServerFn(saveDeliveryPolicy);
  const members = useWorkspaceMembers();
  const q = useQuery({
    queryKey: ["delivery-policy"],
    queryFn: () => get(),
    refetchInterval: 60_000,
  });
  const [enabled, setEnabled] = useState(false);
  const [allowGroups, setAllowGroups] = useState(true);
  const [origins, setOrigins] = useState<Origins>({
    user: true,
    system: true,
    workflow: true,
    import: false,
  });
  const [creator, setCreator] = useState<string | null>(null);
  const [owner, setOwner] = useState<string | null>(null);

  useEffect(() => {
    const p = q.data?.policy;
    if (!q.data) return;
    setEnabled(false);
    setAllowGroups(p?.allow_groups ?? true);
    setOrigins(p?.origins ?? { user: true, system: true, workflow: true, import: false });
    setCreator(p?.project_creator_id ?? null);
    setOwner(p?.default_operational_owner_id ?? null);
  }, [q.data]);

  const m = useMutation({
    mutationFn: () =>
      save({
        data: {
          enabled: false,
          allowGroups,
          origins,
          creatorId: creator,
          defaultOwnerId: owner,
          resetActivation: false,
        },
      }),
    onSuccess: () => {
      toast.success("Política de entrega salva.");
      void qc.invalidateQueries({ queryKey: ["delivery-policy"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const lastRun = q.data?.worker.last_run_at ? new Date(q.data.worker.last_run_at) : null;
  const workerStale = !lastRun || Date.now() - lastRun.getTime() > 10 * 60_000;
  const jobs = q.data?.jobs ?? {};
  const memberOptions = members.data ?? [];

  return (
    <div className="space-y-6 pb-10">
      <PageHeader
        eyebrow="TechProjects · Configurações"
        title="Entrega de negócios"
        description="A criação automática de projetos em negócios ganhos foi desativada. Vincule negócios a projetos existentes manualmente na ficha do negócio ou pela conciliação."
      />
      {q.isLoading ? (
        <Skeletons.Card />
      ) : q.isError ? (
        <div className="space-y-2">
          <p className="text-sm text-muted-foreground">
            Não foi possível carregar a política. Esta tela é só para administradores ativos do
            workspace.
          </p>
          <Button variant="outline" size="sm" onClick={() => void q.refetch()}>
            Tentar novamente
          </Button>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <MetricCard label="Na fila" value={String((jobs.pending ?? 0) + (jobs.running ?? 0))} />
            <MetricCard
              label="Com falha"
              value={String(jobs.failed ?? 0)}
              tone={(jobs.failed ?? 0) > 0 ? "negative" : undefined}
            />
            <MetricCard
              label="Projetos criados automaticamente"
              value={String(q.data?.projects.auto ?? 0)}
            />
            <MetricCard label="Revisões abertas" value={String(q.data?.reviews_open ?? 0)} />
          </div>

          <FormSection
            title="Criação automática"
            description="Desativada para todas as modalidades e funis. Nenhum negócio ganho cria projeto automaticamente."
          >
            <div className="space-y-4">
              <div
                role="status"
                className="space-y-1.5 rounded-md border border-border bg-muted/40 p-3 text-sm"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <StatusBadge status="closed" label="Desativada" />
                  <span className="font-medium text-foreground">
                    Projetos não são mais criados automaticamente ao ganhar negócios
                  </span>
                </div>
                <ul className="list-disc space-y-1 pl-5 text-muted-foreground">
                  <li>
                    <strong>Outsourcing:</strong> cada negócio pode representar um profissional da
                    mesma empresa cliente; gerar um projeto por negócio não reflete a operação.
                  </li>
                  <li>
                    <strong>Fábrica de software e consultoria:</strong> complementos de horas
                    pertencem a um projeto já existente; criar automaticamente gera duplicidade.
                  </li>
                  <li>
                    <strong>Hunting:</strong> a entrega ocorre no TechHire (vagas), sem projeto de
                    horas no TechProjects.
                  </li>
                </ul>
              </div>
              <label className="flex items-start gap-3">
                <Switch checked={false} disabled aria-label="Criação automática desativada" />
                <span className="text-sm text-muted-foreground">
                  <span className="font-medium">
                    Criar ou vincular o projeto quando o negócio for ganho
                  </span>
                  <span className="block">
                    Opção indisponível. Use “Vincular existente” na aba Entrega do negócio ou a{" "}
                    <Link
                      to="/projects/settings/imports/reconciliation"
                      search={{ tab: "deals" }}
                      className="text-primary hover:underline"
                    >
                      conciliação de negócios
                    </Link>
                    .
                  </span>
                </span>
              </label>
              <label className="flex items-start gap-3">
                <Switch
                  checked={allowGroups}
                  disabled={!canManage}
                  onCheckedChange={setAllowGroups}
                  aria-label="Permitir vários projetos por entrega"
                />
                <span className="text-sm">
                  <span className="font-medium">Permitir vários projetos por entrega</span>
                  <span className="block text-muted-foreground">
                    Vale para vínculos e criação manual: permite associar grupos de itens do negócio
                    a projetos distintos.
                  </span>
                </span>
              </label>
            </div>
          </FormSection>

          <FormSection
            title="Origem do ganho"
            description="Bloqueado enquanto a criação automática estiver desativada; nenhuma origem dispara geração de projeto."
          >
            <div className="space-y-3">
              {ORIGIN_ROWS.map((o) => (
                <label key={o.key} className="flex items-start gap-3">
                  <Switch checked={false} disabled aria-label={o.label} />
                  <span className="text-sm text-muted-foreground">
                    <span className="font-medium">{o.label}</span>
                    <span className="block">{o.hint}</span>
                  </span>
                </label>
              ))}
            </div>
          </FormSection>

          <FormSection
            title="Pessoas"
            description="Nenhuma permissão, papel ou membership é concedido por estas escolhas."
          >
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="dd-creator">Criador dos projetos automáticos (obrigatório)</Label>
                <Select
                  value={creator ?? NONE}
                  onValueChange={(v) => setCreator(v === NONE ? null : v)}
                >
                  <SelectTrigger id="dd-creator">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NONE}>Escolha</SelectItem>
                    {memberOptions.map((u) => (
                      <SelectItem key={u.user_id} value={u.user_id}>
                        {u.full_name ?? members.nameFor(u.user_id)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-xs text-muted-foreground">
                  Fica como dono técnico do registro. O vendedor nunca é usado como gestor.
                </p>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="dd-owner">Responsável operacional padrão (opcional)</Label>
                <Select
                  value={owner ?? NONE}
                  onValueChange={(v) => setOwner(v === NONE ? null : v)}
                >
                  <SelectTrigger id="dd-owner">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NONE}>Nenhum (fica pendente em cada projeto)</SelectItem>
                    {memberOptions.map((u) => (
                      <SelectItem key={u.user_id} value={u.user_id}>
                        {u.full_name ?? members.nameFor(u.user_id)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
          </FormSection>

          <FormSection
            title="Agendador"
            description="Processa a fila com novas tentativas automáticas."
          >
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <StatusBadge
                status={workerStale ? "onhold" : "open"}
                label={workerStale ? "Sem execução recente" : "Em execução"}
              />
              <span className="text-muted-foreground">
                Último ciclo: {lastRun ? formatDateTime(lastRun.toISOString()) : "nunca"}. Roda no
                próprio banco a cada 2 minutos e não depende da publicação; as ações nas fichas
                aparecem na versão publicada só depois de publicar.
              </span>
            </div>
            <p className="mt-2 text-sm">
              Negócios ganhos antes da ativação:{" "}
              <Link
                to="/projects/settings/imports/reconciliation"
                search={{ tab: "deals" }}
                className="text-primary hover:underline"
              >
                conciliar o histórico
              </Link>
              .
            </p>
          </FormSection>

          <div className="flex justify-end">
            <Button disabled={!canManage || m.isPending || enabled} onClick={() => m.mutate()}>
              {m.isPending ? "Salvando…" : "Salvar política"}
            </Button>
          </div>
        </>
      )}
    </div>
  );
}
