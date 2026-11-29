import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ListFilter, RotateCcw, Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
} from "@/components/ui/sheet";
import { AudienceGroupsEditor } from "@/components/whatsapp/audience-groups-editor";
import { useWorkspaceMembers } from "@/hooks/use-workspace-members";
import {
  getContactAdvancedFields,
  listContactAdvancedValues,
} from "@/lib/contact-advanced-filters.functions";
import {
  EMPTY_CONTACT_ADVANCED,
  validContactAdvanced,
  type ContactAdvancedFilters,
} from "@/lib/contact-advanced-filters";

export function ContactAdvancedFiltersButton({
  value,
  workspace,
  onApply,
}: {
  value: ContactAdvancedFilters;
  workspace: string;
  onApply: (next: ContactAdvancedFilters) => void;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(value);
  const getFields = useServerFn(getContactAdvancedFields);
  const getValues = useServerFn(listContactAdvancedValues);
  const { data: members = [] } = useWorkspaceMembers();
  const q = useQuery({
    queryKey: ["contact-advanced-fields", workspace],
    queryFn: () => getFields({ data: { workspace } }),
    enabled: open,
    staleTime: 60_000,
  });
  const count = value.groups.reduce((n, g) => n + g.filters.length, 0);
  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        if (next) setDraft(structuredClone(value));
        setOpen(next);
      }}
    >
      <Button
        variant={count ? "secondary" : "outline"}
        size="sm"
        onClick={() => {
          setDraft(structuredClone(value));
          setOpen(true);
        }}
      >
        <ListFilter className="mr-1.5 h-4 w-4" /> Filtros avançados{count ? ` (${count})` : ""}
      </Button>
      <SheetContent className="flex w-full flex-col p-0 sm:max-w-2xl">
        <SheetHeader className="border-b p-5 text-left">
          <SheetTitle>Todos os filtros</SheetTitle>
          <SheetDescription>Contatos</SheetDescription>
        </SheetHeader>
        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          {q.isLoading ? (
            <p role="status" className="text-sm text-muted-foreground">
              Carregando campos…
            </p>
          ) : q.isError ? (
            <div role="alert" className="space-y-3 text-sm">
              <p className="text-destructive">Não foi possível carregar os campos disponíveis.</p>
              <Button variant="outline" onClick={() => void q.refetch()}>
                Tentar novamente
              </Button>
            </div>
          ) : q.data ? (
            <AudienceGroupsEditor
              base="contacts"
              groups={draft.groups}
              groupsLogic={draft.groupsLogic}
              onChange={(groups) => setDraft((d) => ({ ...d, groups }))}
              onGroupsLogicChange={(groupsLogic) => setDraft((d) => ({ ...d, groupsLogic }))}
              fields={q.data}
              members={members.map((m) => ({ value: m.user_id, label: m.full_name || m.user_id }))}
              valuesQueryKey={`contact-advanced-values:${workspace}`}
              loadValues={(input) => getValues({ data: { ...input, workspace } })}
            />
          ) : null}
        </div>
        <div className="flex flex-wrap justify-between gap-2 border-t bg-background p-4">
          <Button
            variant="ghost"
            onClick={() => {
              setDraft(EMPTY_CONTACT_ADVANCED);
              onApply(EMPTY_CONTACT_ADVANCED);
              setOpen(false);
            }}
          >
            <RotateCcw className="mr-1.5 h-4 w-4" />
            Limpar tudo
          </Button>
          <Button
            disabled={q.isLoading || q.isError || !q.data || !validContactAdvanced(draft, q.data)}
            onClick={() => {
              onApply(draft);
              setOpen(false);
            }}
          >
            <Check className="mr-1.5 h-4 w-4" />
            Aplicar
          </Button>
        </div>
      </SheetContent>
    </Sheet>
  );
}
