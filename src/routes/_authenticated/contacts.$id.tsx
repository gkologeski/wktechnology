import { PersonPhotoEditor } from "@/components/people/person-photo-editor";
import { RecordEnrichedBadge } from "@/components/enrichment/record-enriched-badge";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { ArrowLeft, Trash2 } from "lucide-react";
import { MergeRecordButton } from "@/components/merge/merge-record-dialog";
import { Button } from "@/components/ui/button";
import { ActivityTimeline } from "@/components/activity-timeline";
import { AiSummaryPanel } from "@/components/ai/ai-summary-panel";
import { PropertiesPanel } from "@/components/properties-panel";
import { RecordLayout } from "@/components/record/record-layout";
import { WhatsAppSuppressionNotice } from "@/components/whatsapp/whatsapp-suppression-notice";
import { AssociationsPanel } from "@/components/record/associations-panel";
import { useRealtimeInvalidate } from "@/hooks/use-realtime-invalidate";
import { qk } from "@/lib/entity-queries";

import type { Contact, Company } from "@/lib/db-types";
import { toast } from "sonner";
import { confirmDialog } from "@/components/ui/confirm-dialog";
import { deleteRowGuarded } from "@/lib/delete-guard";
import { useCanDelete, DELETE_NOT_ALLOWED_TITLE } from "@/lib/access-control/use-can-delete";
import { useIsLinkedOnly } from "@/hooks/use-rep-restricted";
import { ContactSignerFields } from "@/components/contacts/contact-signer-fields";
import { LinkedContactSummary } from "@/components/record/linked-record-summary";

export const Route = createFileRoute("/_authenticated/contacts/$id")({
  head: () => ({
    meta: [
      { title: "Contato | TechSales" },
      {
        name: "description",
        content: "Ficha do contato e classificação profissional no TechSales.",
      },
      { property: "og:title", content: "Contato | TechSales" },
      { property: "og:description", content: "Ficha e classificação profissional do contato." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: ContactDetail,
});

function ContactDetail() {
  const { id } = Route.useParams();
  const navigate = useNavigate();
  const qc = useQueryClient();

  const contactQ = useQuery({
    queryKey: qk.contact(id),
    queryFn: async () => {
      const { data, error } = await supabase
        .from("contacts")
        .select("*")
        .eq("id", id)
        .maybeSingle();
      if (error) throw error;
      return (data as Contact | null) ?? null;
    },
  });
  const contact = contactQ.data ?? null;
  const loading = contactQ.isLoading;
  const loadError = contactQ.error ? (contactQ.error as Error).message : null;

  const companyQ = useQuery({
    queryKey: qk.company(contact?.company_id ?? "none"),
    enabled: !!contact?.company_id,
    queryFn: async () => {
      const companyId = contact?.company_id;
      if (!companyId) return null;
      const { data } = await supabase
        .from("companies")
        .select("*")
        .eq("id", companyId)
        .maybeSingle();
      return (data as Company | null) ?? null;
    },
  });
  const company = companyQ.data ?? null;
  const load = () => qc.invalidateQueries({ queryKey: qk.contact(id) });

  useRealtimeInvalidate([
    { table: "contacts", filter: `id=eq.${id}`, queryKeys: [qk.contact(id)] },
    {
      table: "activities",
      filter: `related_contact_id=eq.${id}`,
      queryKeys: [qk.activities("related_contact_id", id)],
    },
  ]);

  const { canDeleteRecord, isLoading: deletePermLoading } = useCanDelete("techsales.contacts");
  const canDelete = !deletePermLoading && canDeleteRecord(contact);
  const linkedOnly = useIsLinkedOnly(contact);

  if (loading && !contact)
    return <p className="text-sm text-muted-foreground p-6">Carregando...</p>;
  if (loadError)
    return (
      <div className="p-6 space-y-3">
        <p className="text-sm text-destructive">Erro ao carregar contato: {loadError}</p>
        <Button variant="outline" size="sm" asChild>
          <Link to="/contacts">
            <ArrowLeft className="h-4 w-4 mr-1" /> Voltar
          </Link>
        </Button>
      </div>
    );
  if (!contact)
    return (
      <div className="p-6 space-y-3">
        <p className="text-sm text-muted-foreground">
          Contato não encontrado ou você não tem acesso a ele.
        </p>
        <Button variant="outline" size="sm" asChild>
          <Link to="/contacts">
            <ArrowLeft className="h-4 w-4 mr-1" /> Voltar
          </Link>
        </Button>
      </div>
    );
  if (linkedOnly)
    return <LinkedContactSummary contact={contact} companyName={company?.name ?? null} />;

  const remove = async () => {
    if (!canDelete) {
      toast.error(DELETE_NOT_ALLOWED_TITLE);
      return;
    }
    if (!(await confirmDialog("Excluir contato?"))) return;
    const res = await deleteRowGuarded("contacts", contact.id);
    if (!res.ok) {
      toast.error(res.message);
      return;
    }
    toast.success("Excluído");
    qc.removeQueries({ queryKey: qk.contact(id) });
    await qc.invalidateQueries({ queryKey: ["contacts"] });
    navigate({ to: "/contacts" });
  };

  const fullName = `${contact.first_name} ${contact.last_name ?? ""}`.trim() || "Sem nome";

  const header = (
    <div className="bg-card rounded-2xl shadow-sm border border-border/60 p-6 flex items-center justify-between gap-4 flex-wrap">
      <div className="flex items-center gap-5 min-w-0">
        <Button variant="ghost" size="icon" asChild className="rounded-full">
          <Link to="/contacts">
            <ArrowLeft className="h-4 w-4" />
          </Link>
        </Button>
        <PersonPhotoEditor
          entity="contact"
          id={contact.id}
          name={fullName}
          hasPhoto={!!contact.photo_url}
          photoSource={contact.photo_source}
          onChanged={load}
        />
        <div className="min-w-0">
          <div className="flex items-center gap-2 min-w-0">
            <h1 className="text-2xl font-bold text-foreground truncate">{fullName}</h1>
            <RecordEnrichedBadge entity="contact" id={contact.id} />
          </div>
          <p className="text-muted-foreground text-sm truncate">
            {contact.job_title && <span>{contact.job_title}</span>}
            {contact.job_title && company && <span> em </span>}
            {company && (
              <Link
                to="/companies/$id"
                params={{ id: company.id }}
                className="text-primary hover:underline"
              >
                {company.name}
              </Link>
            )}
            {!contact.job_title && !company && <span>{contact.email ?? "sem email"}</span>}
          </p>
        </div>
      </div>

      <div className="flex items-center gap-2">
        <MergeRecordButton
          entity="contacts"
          recordId={id}
          record={contact as Record<string, unknown> | null | undefined}
          onMerged={(pid) => {
            if (pid !== id) navigate({ to: "/contacts/$id", params: { id: pid } });
          }}
        />
        <Button
          variant="ghost"
          size="icon"
          className="text-muted-foreground hover:text-destructive hover:bg-destructive/10 rounded-lg"
          onClick={remove}
          disabled={!canDelete}
          aria-disabled={!canDelete}
          title={canDelete ? "Excluir contato" : DELETE_NOT_ALLOWED_TITLE}
          aria-label="Excluir contato"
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
          <>
            <WhatsAppSuppressionNotice entity="contact" id={contact.id} />
            <PropertiesPanel
              entity="contacts"
              table="contacts"
              row={contact as unknown as Record<string, unknown> & { id: string }}
              props={[
                { key: "first_name", label: "Nome", primary: true },
                { key: "last_name", label: "Sobrenome", primary: true },
                { key: "email", label: "Email", type: "email", primary: true },
                { key: "phone", label: "Telefone", type: "tel", primary: true },
                { key: "phone_ext", label: "Ramal", primary: true },
                { key: "mobile_phone", label: "Celular", type: "tel", primary: true },
                { key: "whatsapp_e164", label: "WhatsApp", type: "tel", primary: true },
                { key: "job_title", label: "Cargo", primary: true },
                { key: "cargo_resumido", label: "Cargo resumido", primary: true },
                { key: "area_atuacao", label: "Área de atuação", primary: true },
                { key: "nivel_hierarquico", label: "Nível hierárquico", primary: true },
                { key: "notes", label: "Notas" },
              ]}
              onSaved={load}
            />
            <ContactSignerFields
              key={`${contact.id}-${String((contact.custom_fields as Record<string, unknown> | null)?.cpf ?? "")}`}
              contactId={contact.id}
              customFields={contact.custom_fields as Record<string, unknown> | null}
              onSaved={load}
            />
          </>
        }
        center={
          <>
            <AiSummaryPanel entity="contact" entityId={contact.id} />
            <ActivityTimeline relatedKey="related_contact_id" relatedId={contact.id} />
          </>
        }
        right={
          <AssociationsPanel
            entity="contact"
            entityId={contact.id}
            companyId={contact.company_id}
          />
        }
      />
    </>
  );
}
