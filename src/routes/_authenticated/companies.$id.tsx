import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { supabase } from "@/integrations/supabase/client";
import { ArrowLeft, Trash2, ExternalLink, Sparkles, Loader2 } from "lucide-react";
import { MergeRecordButton } from "@/components/merge/merge-record-dialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { ActivityTimeline } from "@/components/activity-timeline";
import { PropertiesPanel } from "@/components/properties-panel";
import { RecordLayout } from "@/components/record/record-layout";
import { AssociationsPanel } from "@/components/record/associations-panel";
import { LinkedProjectsCard } from "@/components/projects/linked-projects-card";
import { CompanyLogoEditor } from "@/components/companies/company-logo-editor";
import { RecordEnrichedBadge } from "@/components/enrichment/record-enriched-badge";
import { usePermissions } from "@/lib/access-control/use-permissions";
import { useSalesCapabilities } from "@/lib/access-control/use-sales-capabilities";
import { useAuth } from "@/lib/auth";
import { CompanyHierarchy } from "@/components/companies/company-hierarchy";
import { enrichCompanyByCNPJ } from "@/lib/integrations/brasilapi-cnpj.functions";
import { useRealtimeInvalidate } from "@/hooks/use-realtime-invalidate";
import { qk } from "@/lib/entity-queries";

import type { Company } from "@/lib/db-types";
import { toast } from "sonner";
import { deleteRowGuarded } from "@/lib/delete-guard";
import { useCanDelete, DELETE_NOT_ALLOWED_TITLE } from "@/lib/access-control/use-can-delete";
import { confirmDialog } from "@/components/ui/confirm-dialog";
import { translateFieldValue } from "@/lib/i18n/hubspot-values";
import { useIsLinkedOnly } from "@/hooks/use-rep-restricted";
import { LinkedCompanySummary } from "@/components/record/linked-record-summary";

export const Route = createFileRoute("/_authenticated/companies/$id")({
  head: () => ({
    meta: [
      { title: "Empresa | TechSales" },
      { name: "description", content: "Dados da empresa e faixa de funcionários no TechSales." },
      { property: "og:title", content: "Empresa | TechSales" },
      { property: "og:description", content: "Dados da empresa e Porte Descritivo." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: CompanyDetail,
});

function CompanyDetail() {
  const { id } = Route.useParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [enriching, setEnriching] = useState(false);
  const runEnrich = useServerFn(enrichCompanyByCNPJ);

  const { data: company } = useQuery({
    queryKey: qk.company(id),
    queryFn: async () => {
      const { data, error } = await supabase
        .from("companies")
        .select("*")
        .eq("id", id)
        .maybeSingle();
      if (error) throw error;
      return (data as Company | null) ?? null;
    },
  });
  const load = () => qc.invalidateQueries({ queryKey: qk.company(id) });

  useRealtimeInvalidate([
    { table: "companies", filter: `id=eq.${id}`, queryKeys: [qk.company(id)] },
    {
      table: "activities",
      filter: `related_company_id=eq.${id}`,
      queryKeys: [qk.activities("related_company_id", id)],
    },
  ]);
  const { canDeleteRecord, isLoading: deletePermLoading } = useCanDelete("techsales.companies");
  const canDelete = !deletePermLoading && canDeleteRecord(company);
  const linkedOnly = useIsLinkedOnly(company);
  const { can, canAny } = usePermissions();
  const { user } = useAuth();
  const capabilities = useSalesCapabilities("companies", [id]);
  const canUpdateCompany = capabilities.for(id).can_update;
  const isOwn = !!user && (company?.owner_id === user.id || company?.assigned_to === user.id);
  const canEditLogo =
    can("techsales.companies.manage.workspace") || (can("techsales.companies.update.own") && isOwn);
  const canEnrichCnpj =
    canUpdateCompany &&
    (canAny([
      "techsales.prospecting_enrichment.manage.own",
      "techsales.prospecting_enrichment.manage.team",
      "techsales.prospecting_enrichment.manage.workspace",
      "techsales.companies.update.own",
      "techsales.companies.update.team",
      "techsales.companies.update.workspace",
    ]) ||
      canEditLogo);

  if (!company) return <p className="text-sm text-muted-foreground">Carregando...</p>;
  if (linkedOnly)
    return (
      <LinkedCompanySummary
        company={company as unknown as Parameters<typeof LinkedCompanySummary>[0]["company"]}
      />
    );

  const remove = async () => {
    if (!canDelete) {
      toast.error(DELETE_NOT_ALLOWED_TITLE);
      return;
    }
    if (!(await confirmDialog("Excluir empresa?"))) return;
    const res = await deleteRowGuarded("companies", company.id);
    if (!res.ok) {
      toast.error(res.message);
      return;
    }
    toast.success("Excluído");
    qc.removeQueries({ queryKey: qk.company(id) });
    await qc.invalidateQueries({ queryKey: ["companies"] });
    navigate({ to: "/companies" });
  };

  const enrich = async () => {
    if (!company?.cnpj) {
      toast.error("Cadastre o CNPJ antes de enriquecer.");
      return;
    }
    if (!canEnrichCnpj) {
      toast.error("Você não tem permissão para enriquecer esta empresa.");
      return;
    }
    setEnriching(true);
    try {
      const res = await runEnrich({ data: { company_id: company.id } });
      if (!res?.ok) {
        toast.error(res?.message ?? "Não foi possível consultar o CNPJ nas bases públicas.");
        return;
      }
      if (res.needsConfirmation) {
        const summary = res.conflicts
          .map((item) => `${item.label} ("${item.current}" → "${item.incoming}")`)
          .join("; ");
        const accepted = await confirmDialog(
          `A consulta do CNPJ retornou valores diferentes para: ${summary}. Deseja substituir os valores atuais? O campo Nome não será alterado.`,
        );
        if (!accepted) {
          toast.info("Substituição cancelada. Nenhum campo foi alterado.");
          return;
        }
        const appliedRes = await runEnrich({ data: { company_id: company.id, overwrite: true } });
        if (!appliedRes?.ok) {
          toast.error(
            appliedRes?.message ?? "Não foi possível consultar o CNPJ nas bases públicas.",
          );
          return;
        }
        const appliedProvider = appliedRes.source === "receitaws" ? "ReceitaWS" : "BrasilAPI";
        toast.success(`Dados da empresa atualizados via ${appliedProvider}.`);
        await load();
        return;
      }
      const providerLabel = res.source === "receitaws" ? "ReceitaWS" : "BrasilAPI";
      toast.success(
        res.applied > 0
          ? `Empresa enriquecida via ${providerLabel}.`
          : "Os dados da empresa já estão alinhados ao CNPJ.",
      );
      await load();
    } catch (e) {
      toast.error((e as { message?: string })?.message ?? "Falha ao enriquecer");
    } finally {
      setEnriching(false);
    }
  };

  const header = (
    <div className="bg-card rounded-2xl shadow-sm border border-border/60 p-6 flex items-center justify-between gap-4 flex-wrap">
      <div className="flex items-center gap-5 min-w-0">
        <Button variant="ghost" size="icon" asChild className="rounded-full">
          <Link to="/companies">
            <ArrowLeft className="h-4 w-4" />
          </Link>
        </Button>
        <CompanyLogoEditor company={company} canEdit={canEditLogo} onChanged={load} />
        <div className="min-w-0">
          <div className="flex items-center gap-2 min-w-0">
            <h1 className="text-2xl font-bold text-foreground truncate">{company.name}</h1>
            <RecordEnrichedBadge entity="company" id={company.id} />
          </div>
          <div className="text-sm text-muted-foreground flex items-center gap-2 flex-wrap mt-0.5">
            {company.industry && (
              <Badge variant="outline" className="rounded-full">
                {translateFieldValue("industry", company.industry)}
              </Badge>
            )}
            {company.city && (
              <span>
                {company.city}
                {company.state ? `/${company.state}` : ""}
              </span>
            )}
            {company.website && (
              <a
                href={company.website}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-primary hover:underline"
              >
                {company.website} <ExternalLink className="h-3 w-3" />
              </a>
            )}
          </div>
        </div>
      </div>
      <div className="flex items-center gap-2">
        <Button
          variant="outline"
          size="sm"
          onClick={enrich}
          disabled={enriching || !canEnrichCnpj || !company.cnpj}
          title={
            !canEnrichCnpj
              ? "Sem permissão para atualizar esta empresa"
              : !company.cnpj
                ? "Cadastre o CNPJ antes de enriquecer"
                : "Consultar Razão Social, Nome Fantasia e demais dados pelo CNPJ"
          }
          className="gap-1.5"
        >
          {enriching ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Sparkles className="h-3.5 w-3.5" />
          )}
          {enriching ? "Enriquecendo…" : "Enriquecer via CNPJ"}
        </Button>
        <MergeRecordButton
          entity="companies"
          recordId={id}
          record={company as Record<string, unknown> | null | undefined}
          onMerged={(pid) => {
            if (pid !== id) navigate({ to: "/companies/$id", params: { id: pid } });
          }}
        />
        <Button
          variant="ghost"
          size="icon"
          className="text-muted-foreground hover:text-destructive hover:bg-destructive/10 rounded-lg"
          onClick={remove}
          disabled={!canDelete}
          aria-disabled={!canDelete}
          title={canDelete ? "Excluir empresa" : DELETE_NOT_ALLOWED_TITLE}
          aria-label="Excluir empresa"
        >
          <Trash2 className="h-4 w-4" />
        </Button>
      </div>
    </div>
  );

  return (
    <>
      <RecordLayout
        synchronizedTimeline
        header={header}
        left={
          <PropertiesPanel
            entity="companies"
            table="companies"
            row={company as unknown as Record<string, unknown> & { id: string }}
            props={[
              { key: "name", label: "Nome", primary: true },
              { key: "legal_name", label: "Razão social", primary: true },
              { key: "trade_name", label: "Nome fantasia", primary: true },
              { key: "domain", label: "Domínio", primary: true },
              { key: "website", label: "Website", type: "url", primary: true },
              { key: "industry", label: "Indústria", primary: true },
              { key: "size", label: "Tamanho", primary: true },
              { key: "size_description", label: "Porte Descritivo", primary: true },
              { key: "phone", label: "Telefone", type: "tel", primary: true },
              { key: "phone_ext", label: "Ramal", primary: true },
              { key: "cnpj", label: "CNPJ", type: "cnpj", primary: true },
              { key: "cep", label: "CEP", type: "cep", primary: true },
              { key: "address", label: "Endereço" },
              { key: "city", label: "Cidade" },
              { key: "state", label: "UF" },
              { key: "notes", label: "Notas" },
            ]}
            onSaved={load}
          />
        }
        center={
          <>
            <ActivityTimeline relatedKey="related_company_id" relatedId={company.id} />
          </>
        }
        right={
          <div className="space-y-4">
            <CompanyHierarchy
              companyId={company.id}
              parentId={
                (company as unknown as { parent_company_id: string | null }).parent_company_id ??
                null
              }
              ownerId={company.owner_id}
            />
            <AssociationsPanel entity="company" entityId={company.id} />
            <LinkedProjectsCard companyId={company.id} />
          </div>
        }
      />
    </>
  );
}
