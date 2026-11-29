import { PersonAvatar } from "@/components/people/person-avatar";
import { EnrichedBadge } from "@/components/enrichment/enriched-badge";
import { useRecentEnrichment } from "@/hooks/use-recent-enrichment";
import { usePersonPhotos } from "@/hooks/use-person-photos";
import { createFileRoute, Link, Outlet, useLocation, useNavigate } from "@tanstack/react-router";
import { applyDerivedFilters } from "@/lib/entity/derived-filter-query";
import { DerivedFilterFields } from "@/components/entity/derived-filter-fields";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRealtimeInvalidate } from "@/hooks/use-realtime-invalidate";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { deleteRowsGuarded, partialDeleteMessage } from "@/lib/delete-guard";
import { Can, usePermissions } from "@/lib/access-control/use-permissions";
import { ContactAdvancedFiltersButton } from "@/components/contacts/contact-advanced-filters";
import {
  getContactExportRows,
  resolveContactAdvancedFilterIds,
} from "@/lib/contact-advanced-filters.functions";
import {
  EMPTY_CONTACT_ADVANCED,
  parseContactAdvanced,
  readContactIdBatches,
  type ContactAdvancedFilters,
} from "@/lib/contact-advanced-filters";
import { useAuth } from "@/lib/auth";
import { readViewAs } from "@/lib/view-as-client";
import { toast } from "sonner";
import type { Contact, Company } from "@/lib/db-types";
import { useGridColumns, type GridColumnDef } from "@/hooks/use-grid-columns";
import { useGridProjection } from "@/hooks/use-grid-projection";
import { buildGridSelect } from "@/lib/grid/dynamic-select";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { BulkActionBar } from "@/components/bulk-action-bar";
import { ExportMenuButton } from "@/components/export-menu-button";
import { exportRows, type ExportFormat } from "@/lib/export/export-rows";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  ChevronDown,
  Download,
  Link2,
  MoreHorizontal,
  Pencil,
  Play,
  Plus,
  Search,
  Sparkles,
} from "lucide-react";
import { BulkEditFieldsDialog } from "@/components/grid/bulk-edit-fields-dialog";
import { useGridSelection } from "@/components/grid/use-grid-selection";
import { startFocusQueue } from "@/lib/focus-queue";
import { BulkEnrichDialog } from "@/components/enrichment/bulk-enrich-dialog";

import { CreateContactDialog } from "@/components/contacts/create-contact-dialog";
import { useAutoCreateParam } from "@/hooks/use-auto-create-param";
import { OwnerFilter, splitOwnerIds, type OwnerFilterValue } from "@/components/owner-filter";
import { useWorkspaceMembers } from "@/hooks/use-workspace-members";
import { SortableColumnHeader, SortableColumns } from "@/components/grid/sortable-columns";

import { getDateRange, type CustomRange, type DatePreset } from "@/lib/date-presets";
import { DateRangeFilter } from "@/components/date-range-filter";

import {
  CheckboxFilter,
  FilterGroup,
  FiltersSidebar,
  HeaderCheckbox,
  InitialsAvatar,
  Pagination,
  Pill,
  RadioFilter,
  Td,
  Th,
  TONES,
  ViewsTabs,
  timeAgo,
  type SortDir,
} from "@/components/crm/hubspot-shell";
import { formatDateTime } from "@/lib/crm";
import { exportRowsToCsv } from "@/lib/csv-export";
import { confirmDialog } from "@/components/ui/confirm-dialog";
import { deniedIfUnaffected } from "@/lib/access-control/rls-denied";
import { useCompanyLogos } from "@/hooks/use-company-logos";
import { CompanyAvatar, CompanyAvatarFromInfo } from "@/components/companies/company-avatar";
import {
  RESPONSIBLE_COLUMNS_FULL,
  responsibleId,
  responsibleOrExpr,
} from "@/lib/entity/responsible";

export const Route = createFileRoute("/_authenticated/contacts")({
  head: () => ({
    meta: [
      { title: "Contatos | TechSales" },
      { name: "description", content: "Contatos e classificação profissional no TechSales." },
      { property: "og:title", content: "Contatos | TechSales" },
      { property: "og:description", content: "Base de Contatos e classificação profissional." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  validateSearch: (search: Record<string, unknown>): { advanced?: unknown } =>
    search["advanced"] === undefined || search["advanced"] === ""
      ? {}
      : { advanced: search["advanced"] },
  component: ContactsPage,
});

const LIFECYCLE_STAGES = [
  { value: "subscriber", label: "Assinante", tone: "slate" as const },
  { value: "lead", label: "Lead", tone: "sky" as const },
  { value: "marketingqualifiedlead", label: "MQL", tone: "violet" as const },
  { value: "salesqualifiedlead", label: "SQL", tone: "indigo" as const },
  { value: "opportunity", label: "Oportunidade", tone: "amber" as const },
  { value: "customer", label: "Cliente", tone: "emerald" as const },
  { value: "evangelist", label: "Evangelizador", tone: "fuchsia" as const },
  { value: "other", label: "Outro", tone: "slate" as const },
];

type ViewId = "all" | "mine" | "unassigned" | "new_week";
const VIEWS = [
  { id: "all" as const, label: "Todos os contatos" },
  { id: "mine" as const, label: "Meus contatos" },
  { id: "unassigned" as const, label: "Sem responsável" },
  { id: "new_week" as const, label: "Criados esta semana" },
];

type SortKey = string;
const DECLARED_SORT_KEYS = ["first_name", "created_at", "updated_at"] as const;

/**
 * Colunas sempre necessárias no grid de contatos (células, filtros, seleção em
 * massa e ações de linha). As colunas escolhidas no editor entram por cima,
 * validadas contra o catálogo real da entidade.
 */
const BASE_CONTACT_KEYS = [
  "id",
  "first_name",
  "last_name",
  "email",
  "phone",
  "mobile_phone",
  "whatsapp_e164",
  "job_title",
  "cargo_resumido",
  "area_atuacao",
  "nivel_hierarquico",
  "company_id",
  "company_name",
  "lifecyclestage",
  "owner_id",
  "assigned_to",
  "assigned_user_id",
  "hubspot_owner_id",
  "created_at",
  "updated_at",
] as const;

type Filters = {
  derived?: Record<string, string>;
  lifecycle: string[];
  companyIds: string[];
  createdPreset: DatePreset;
  createdCustom: CustomRange;
  ownerIds: string[];
  includeUnassigned: boolean;
};
const DEFAULT_FILTERS: Filters = {
  lifecycle: [],
  companyIds: [],
  createdPreset: "any",
  createdCustom: {},
  ownerIds: [],
  includeUnassigned: false,
};

function ContactsPage() {
  const location = useLocation();
  if (location.pathname !== "/contacts") return <Outlet />;
  return <ContactsHubspotView />;
}

function ContactsHubspotView() {
  const { user } = useAuth();
  const { nameFor, initialsFor } = useWorkspaceMembers();

  const permissions = usePermissions();
  const { workspaceId, canAny } = permissions;
  const exportContactRows = useServerFn(getContactExportRows);
  const exportKeys = ["own", "team", "workspace"].map(
    (scope) => `techsales.contacts.export.${scope}`,
  );
  const canExport =
    !permissions.isLoading &&
    !permissions.isError &&
    !!user?.id &&
    !!workspaceId &&
    !readViewAs()?.readOnly &&
    readViewAs()?.mode !== "role" &&
    canAny(exportKeys);
  const exportContext = JSON.stringify([
    user?.id,
    workspaceId,
    [...permissions.permissions].sort(),
    !!readViewAs()?.readOnly,
    readViewAs()?.mode,
  ]);
  const currentExportContext = useRef({ key: exportContext, canExport });
  currentExportContext.current = { key: exportContext, canExport };
  useEffect(() => {
    currentExportContext.current = { key: exportContext, canExport };
    return () => {
      currentExportContext.current = { key: "unmounted", canExport: false };
    };
  }, [exportContext, canExport]);
  const advancedSearch = Route.useSearch().advanced ?? "";
  const resolveAdvanced = useServerFn(resolveContactAdvancedFilterIds);
  const advancedParsed = useMemo(() => {
    try {
      return { value: parseContactAdvanced(advancedRaw), error: null };
    } catch (e) {
      return {
        value: EMPTY_CONTACT_ADVANCED,
        error: e instanceof Error ? e.message : "Filtros inválidos.",
      };
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [advancedSearch]);
  const advancedActive = advancedParsed.error !== null || advancedParsed.value.groups.length > 0;
  const canFilter =
    !!workspaceId &&
    canAny([
      "techsales.contacts.view.own",
      "techsales.contacts.view.team",
      "techsales.contacts.view.workspace",
    ]);
  const applyAdvanced = (next: ContactAdvancedFilters) => {
    clearSelection();
    setPage(0);
    void navigate({
      to: "/contacts",
      search: (prev) => ({ ...prev, advanced: next.groups.length ? next : undefined }),
    });
  };
  const qc = useQueryClient();
  useRealtimeInvalidate([{ table: "contacts", queryKeys: [["contacts"]] }]);
  const navigate = useNavigate();

  const [activeView, setActiveView] = useState<ViewId>("all");
  const [filters, setFilters] = useState<Filters>(DEFAULT_FILTERS);
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [sortKey, setSortKey] = useState<SortKey>("created_at");
  const [sortDir, setSortDir] = useState<SortDir>("desc");
  const projection = useGridProjection({
    gridKey: "contacts",
    entity: "contacts",
    declaredSortKeys: DECLARED_SORT_KEYS,
  });
  // Reaplica a ordenação salva do usuário na primeira carga da preferência.
  const sortHydrated = useRef(false);
  useEffect(() => {
    if (sortHydrated.current || !projection.sortKey) return;
    sortHydrated.current = true;
    setSortKey(projection.sortKey);
    setSortDir(projection.sortDir ?? "asc");
  }, [projection.sortKey, projection.sortDir]);
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(50);
  const [enrichIds, setEnrichIds] = useState<string[] | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  useAutoCreateParam(() => setCreateOpen(true));

  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(search), 300);
    return () => clearTimeout(t);
  }, [search]);
  useEffect(() => {
    setPage(0);
  }, [
    activeView,
    filters,
    debouncedSearch,
    sortKey,
    sortDir,
    pageSize,
    advancedSearch,
    workspaceId,
  ]);

  // Lista usada apenas no filtro lateral (mostra as primeiras empresas por nome).
  const { data: companies = [] } = useQuery({
    queryKey: ["companies", "select"],
    queryFn: async () => {
      const { data } = await supabase.from("companies").select("id,name").order("name").limit(200);
      return (data ?? []) as Pick<Company, "id" | "name">[];
    },
  });

  // One query for list, count, global selection, queue and exports.
  const buildFilteredQuery = (select: string) => {
    if (advancedActive) {
      if (advancedParsed.error) throw new Error(advancedParsed.error);
      if (!workspaceId || !canFilter)
        throw new Error("Selecione um workspace com acesso aos contatos.");
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let q: any =
      advancedActive && workspaceId
        ? supabase
            .rpc(
              "contacts_advanced_search",
              {
                p_workspace: workspaceId,
                p_groups: compileAudienceGroups("contacts", advancedParsed.value.groups),
                p_groups_logic: advancedParsed.value.groupsLogic,
              },
              { count: "exact" },
            )
            .select(select)
        : supabase.from("contacts").select(select, { count: "exact" });
    if (workspaceId) q = q.eq("workspace_id", workspaceId);
    // Contatos só financeiros (Conta Azul) não aparecem no TechSales.
    q = q.eq("audience", "sales");

    if (activeView === "mine" && user?.id) {
      q = q.or(responsibleOrExpr([user.id], { columns: RESPONSIBLE_COLUMNS_FULL }));
    }
    if (activeView === "unassigned")
      q = q.or(
        responsibleOrExpr([], { columns: RESPONSIBLE_COLUMNS_FULL, includeUnassigned: true }),
      );
    if (activeView === "new_week") {
      const since = new Date(Date.now() - 7 * 86_400_000).toISOString();
      q = q.gte("created_at", since);
    }
    q = applyDerivedFilters(q, filters.derived);
    if (filters.lifecycle.length) q = q.in("lifecyclestage", filters.lifecycle);
    if (filters.companyIds.length) q = q.in("company_id", filters.companyIds);
    if (filters.createdPreset !== "any") {
      const { start, end } = getDateRange(filters.createdPreset, new Date(), filters.createdCustom);
      if (start) q = q.gte("created_at", start.toISOString());
      if (end) q = q.lt("created_at", end.toISOString());
    }

    const { userIds } = splitOwnerIds(filters.ownerIds);
    const ownerClauses: string[] = [];
    if (userIds.length > 0) {
      ownerClauses.push(responsibleOrExpr(userIds, { columns: RESPONSIBLE_COLUMNS_FULL }));
    }
    if (filters.includeUnassigned)
      ownerClauses.push(
        responsibleOrExpr([], { columns: RESPONSIBLE_COLUMNS_FULL, includeUnassigned: true }),
      );
    if (ownerClauses.length > 0) {
      q = q.or(ownerClauses.join(","));
    }

    const term = debouncedSearch.trim().replace(/[,()]/g, " ").trim();
    if (term) {
      // Suporta múltiplas palavras: cada token precisa casar com algum dos
      // campos (AND entre tokens, OR entre campos).
      const tokens = term.split(/\s+/).filter(Boolean);
      for (const tk of tokens) {
        q = q.or(
          [
            `first_name.ilike.%${tk}%`,
            `last_name.ilike.%${tk}%`,
            `email.ilike.%${tk}%`,
            `phone.ilike.%${tk}%`,
          ].join(","),
        );
      }
    }

    return q;
  };
  const loadMatchingIds = async (max = 50_001): Promise<string[]> => {
    const ids: string[] = [];
    for (let offset = 0; offset < max; offset += 1000) {
      const end = Math.min(offset + 999, max - 1);
      const { data, error } = await buildFilteredQuery("id").order("id").range(offset, end);
      if (error) throw error;
      const batch = (data ?? []) as unknown as { id: string }[];
      ids.push(...batch.map((r) => r.id));
      if (batch.length < end - offset + 1) break;
    }
    return ids;
  };
  const loadFilteredRows = async (select: string, max = 50_000): Promise<Contact[]> => {
    const out: Contact[] = [];
    for (let offset = 0; offset < max; offset += 1000) {
      const end = Math.min(offset + 999, max - 1);
      const { data, error } = await buildFilteredQuery(select)
        .order(sortKey, { ascending: sortDir === "asc" })
        .order("id", { ascending: true })
        .range(offset, end);
      if (error) throw error;
      const batch = (data ?? []) as unknown as Contact[];
      out.push(...batch);
      if (batch.length < end - offset + 1) break;
    }
    return out;
  };
  const loadContactRows = async (ids: string[], select: string): Promise<Contact[]> =>
    readContactIdBatches(ids, async (batch) => {
      let q = supabase.from("contacts").select(select).eq("audience", "sales").in("id", batch);
      if (workspaceId) q = q.eq("workspace_id", workspaceId);
      const { data, error } = await q;
      if (error) throw error;
      return (data ?? []) as unknown as Contact[];
    });
  const listSelect = buildGridSelect(BASE_CONTACT_KEYS, projection.selectKeys, {
    customFields: projection.needsCustomFields,
    allowed: projection.knownColumns,
  });

  const {
    data: result,
    isLoading,
    isFetching,
    isError,
    error: listError,
    refetch,
  } = useQuery({
    queryKey: [
      "contacts",
      "hubspot-list",
      activeView,
      filters,
      sortKey,
      sortDir,
      debouncedSearch,
      page,
      pageSize,
      user?.id,
      projection.selectSignature,
      projection.needsCustomFields,
      advancedSearch,
      workspaceId,
      canFilter,
    ],
    enabled: !projection.isLoading && !!workspaceId && (!advancedActive || canFilter),
    // Mantém os registros anteriores ao trocar filtro/aba/página.
    placeholderData: advancedParsed.error ? undefined : keepPreviousData,
    queryFn: async () => {
      let q = buildFilteredQuery(listSelect);
      q = q.order(sortKey, { ascending: sortDir === "asc" });
      q = q.range(page * pageSize, page * pageSize + pageSize - 1);

      const { data, error, count } = await q;
      if (error) throw error;
      return { rows: (data ?? []) as unknown as Contact[], count: count ?? 0 };
    },
  });

  const rows = useMemo(() => result?.rows ?? [], [result?.rows]);
  const total = result?.count ?? 0;
  const selection = useGridSelection(rows, {
    loadAllIds: loadMatchingIds,
  });
  const {
    selectedIds,
    allOnPageSelected: allSelected,
    someOnPageSelected: someSelected,
    toggleAllOnPage: toggleAll,
    toggleOne,
    clear: clearSelection,
    selectAllMatching,
    isSelectingAll,
  } = selection;

  useEffect(() => {
    clearSelection();
  }, [advancedSearch, workspaceId, filters, activeView, debouncedSearch, clearSelection]);

  // Busca os nomes das empresas apenas dos contatos da página atual, evitando o
  // teto de registros de uma listagem completa de empresas.
  const pageCompanyIds = useMemo(
    () => Array.from(new Set(rows.map((r) => r.company_id).filter(Boolean) as string[])).sort(),
    [rows],
  );
  const { data: pageCompanyLogos } = useCompanyLogos(pageCompanyIds);
  const { data: contactEnrichedAt } = useRecentEnrichment(
    "contact",
    rows.map((r) => r.id),
  );
  const contactPhotos = usePersonPhotos(rows.map((r) => r.id));
  const companyMap = useMemo(() => {
    const m = new Map<string, string>();
    pageCompanyLogos?.forEach((c, id) => m.set(id, c.name ?? ""));
    return m;
  }, [pageCompanyLogos]);

  const exportData = async (format: ExportFormat, selected?: string[]): Promise<void> => {
    if (!canExport || !workspaceId)
      throw new Error("Você não tem permissão para exportar contatos.");
    const expectedContext = exportContext;
    const ids = selected ?? (advancedActive ? await loadMatchingIds() : rows.map((row) => row.id));
    if (!ids.length) {
      toast.error("Nenhum registro para exportar");
      return;
    }
    if (
      currentExportContext.current.key !== expectedContext ||
      !currentExportContext.current.canExport
    )
      throw new Error("O acesso mudou. Atualize a lista antes de exportar.");
    const out = await exportContactRows({ data: { workspace: workspaceId, ids } });
    if (
      currentExportContext.current.key !== expectedContext ||
      !currentExportContext.current.canExport
    )
      throw new Error("O acesso mudou. Atualize a lista antes de exportar.");
    await exportRows<Record<string, unknown>>(out as unknown as Record<string, unknown>[], {
      filename: "contatos",
      format,
      columns: [
        { header: "Nome", value: (r) => r["first_name"] },
        { header: "Sobrenome", value: (r) => r["last_name"] },
        { header: "Email", value: (r) => r["email"] },
        { header: "Telefone", value: (r) => r["phone"] },
        { header: "Cargo", value: (r) => r["job_title"] },
        { header: "Cargo resumido", value: (r) => r["cargo_resumido"] },
        { header: "Área de atuação", value: (r) => r["area_atuacao"] },
        { header: "Nível hierárquico", value: (r) => r["nivel_hierarquico"] },
        { header: "Estágio", value: (r) => r["lifecyclestage"] },
        { header: "Criado em", value: (r) => r["created_at"] },
        { header: "Atualizado em", value: (r) => r["updated_at"] },
      ],
    });
  };

  const [bulkEditOpen, setBulkEditOpen] = useState(false);

  const onSort = (k: SortKey) => {
    const nextDir: SortDir = sortKey === k ? (sortDir === "asc" ? "desc" : "asc") : "asc";
    setSortKey(k);
    setSortDir(nextDir);
    persistSort(k, nextDir);
  };

  /** Cabeçalho ordenável para as colunas do catálogo dinâmico ("Outros campos"). */
  const autoSortHeader = useCallback(
    (col: { key: string; label: string }) => (
      <Th sortable active={sortKey === col.key} dir={sortDir} onClick={() => onSort(col.key)}>
        {col.label}
      </Th>
    ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sortKey, sortDir],
  );

  // ----- Columns ----------------------------------------------------------
  type ContactRow = (typeof rows)[number];
  const contactColumns = useMemo<GridColumnDef<ContactRow>[]>(
    () => [
      {
        key: "name",
        label: "Nome",
        header: (
          <Th
            sortable
            active={sortKey === "first_name"}
            dir={sortDir}
            onClick={() => onSort("first_name")}
          >
            Nome
          </Th>
        ),
        render: (c) => {
          const full = `${c.first_name ?? ""} ${c.last_name ?? ""}`.trim() || "Sem nome";
          return (
            <div className="flex items-center gap-2.5">
              <PersonAvatar
                name={full}
                seed={c.id}
                photoUrl={contactPhotos[`contact:${c.id}`]}
                className="h-7 w-7 text-[10px]"
              />
              <Link
                to="/contacts/$id"
                params={{ id: c.id }}
                className="truncate font-medium text-primary hover:underline"
              >
                {full}
              </Link>
              <EnrichedBadge at={contactEnrichedAt?.get(c.id)} />
            </div>
          );
        },
      },
      {
        key: "email",
        label: "E-mail",
        className: "text-muted-foreground",
        render: (c) => (c.email ? <span className="truncate">{c.email}</span> : "—"),
      },
      {
        key: "phone",
        label: "Telefone",
        className: "text-muted-foreground",
        render: (c) => {
          const raw = c.phone ?? c.mobile_phone;
          return raw || "—";
        },
      },
      {
        key: "whatsapp_e164",
        label: "WhatsApp",
        className: "text-muted-foreground",
        render: (c) => c.whatsapp_e164 ?? "—",
      },
      {
        key: "job_title",
        label: "Cargo",
        className: "text-muted-foreground",
        render: (c) => c.job_title ?? "—",
      },
      {
        key: "company",
        label: "Empresa",
        render: (c) => {
          const linked = c.company_id ? companyMap.get(c.company_id) : undefined;
          const label = linked ?? c.company_name ?? null;
          if (!label) return <span className="text-muted-foreground">—</span>;
          return c.company_id ? (
            <Link
              to="/companies/$id"
              params={{ id: c.company_id }}
              className="inline-flex min-w-0 items-center gap-2 hover:underline"
              onClick={(e) => e.stopPropagation()}
            >
              <CompanyAvatarFromInfo
                id={c.company_id}
                name={label}
                info={pageCompanyLogos?.get(c.company_id)}
                size="sm"
              />
              <span className="truncate">{label}</span>
            </Link>
          ) : (
            <span className="inline-flex min-w-0 items-center gap-2">
              <CompanyAvatar name={label} seed={label} size="sm" />
              <span className="truncate">{label}</span>
            </span>
          );
        },
      },

      {
        key: "lifecycle",
        label: "Etapa do ciclo",
        render: (c) => {
          const stage = LIFECYCLE_STAGES.find((s) => s.value === c.lifecyclestage);
          return stage ? (
            <Pill tone={stage.tone} label={stage.label} />
          ) : (
            <span className="text-muted-foreground">—</span>
          );
        },
      },
      {
        key: "owner",
        label: "Responsável",
        render: (c) => {
          const rid = responsibleId(c as Parameters<typeof responsibleId>[0]);
          return rid ? (
            <div className="flex items-center gap-2" title={nameFor(rid)}>
              <InitialsAvatar text={initialsFor(rid)} seed={rid} size={6} />
              <span className="truncate text-sm">{nameFor(rid)}</span>
            </div>
          ) : (
            <span className="text-muted-foreground">—</span>
          );
        },
      },
      {
        key: "updated_at",
        label: "Última atividade",
        className: "text-muted-foreground",
        header: (
          <Th
            sortable
            active={sortKey === "updated_at"}
            dir={sortDir}
            onClick={() => onSort("updated_at")}
          >
            Última atividade
          </Th>
        ),
        render: (c) => timeAgo(c.updated_at),
      },
      {
        key: "created_at",
        label: "Criado em",
        className: "text-muted-foreground",
        header: (
          <Th
            sortable
            active={sortKey === "created_at"}
            dir={sortDir}
            onClick={() => onSort("created_at")}
          >
            Criado em
          </Th>
        ),
        render: (c) => formatDateTime(c.created_at),
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      sortKey,
      sortDir,
      nameFor,
      initialsFor,
      companyMap,
      pageCompanyLogos,
      contactPhotos,
      contactEnrichedAt,
    ],
  );
  const DEFAULT_CONTACT_COLS = [
    "name",
    "email",
    "phone",
    "company",
    "lifecycle",
    "owner",
    "created_at",
  ];
  const {
    columns: visibleColumns,
    ColumnsButton,
    ColumnsEditor,
    persistSort,
    reorderColumns,
  } = useGridColumns<ContactRow>({
    gridKey: "contacts",
    columns: contactColumns,
    defaults: DEFAULT_CONTACT_COLS,
    customEntity: "contacts",
    catalogEntity: "contacts",
    sortHeader: autoSortHeader,
  });

  const hasActiveFilters =
    advancedActive ||
    filters.ownerIds.length > 0 ||
    filters.includeUnassigned ||
    filters.lifecycle.length > 0 ||
    filters.companyIds.length > 0 ||
    filters.createdPreset !== "any";

  const removeOne = async (id: string) => {
    if (!(await confirmDialog("Excluir este contato?"))) return;
    const { data: affected, error } = await supabase
      .from("contacts")
      .delete()
      .eq("id", id)
      .select("id");
    if (error) return toast.error(error.message);
    if (deniedIfUnaffected(affected)) return;
    toast.success("Removido");
    qc.invalidateQueries({ queryKey: ["contacts"] });
  };
  const bulkDelete = async () => {
    const ids = Array.from(selectedIds);
    if (!ids.length) return;
    if (!(await confirmDialog(`Excluir ${ids.length} contato(s)?`))) return;
    const tid = toast.loading(`Excluindo 0 de ${ids.length.toLocaleString("pt-BR")}…`);
    const res = await deleteRowsGuarded("contacts", ids, {
      onProgress: (done, total) =>
        toast.loading(
          `Excluindo ${done.toLocaleString("pt-BR")} de ${total.toLocaleString("pt-BR")}…`,
          { id: tid },
        ),
    });
    toast.dismiss(tid);
    if (!res.ok) toast.error(res.message);
    else if (res.deleted < res.requested)
      toast.warning(partialDeleteMessage(res.deleted, res.requested));
    else toast.success(`${res.deleted.toLocaleString("pt-BR")} excluído(s)`);
    qc.invalidateQueries({ queryKey: ["contacts"] });
    if (!res.ok && res.deleted === 0) return;
    clearSelection();
    qc.invalidateQueries({ queryKey: ["contacts"] });
  };

  return (
    <div className="flex h-full flex-col">
      <div className="flex flex-wrap items-center justify-between gap-3 px-1 pb-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Contatos</h1>
          <p className="text-sm text-muted-foreground">
            {isLoading
              ? "Carregando…"
              : `${total.toLocaleString("pt-BR")} registros${isFetching ? " · atualizando…" : ""}`}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {canFilter && workspaceId && (
            <ContactAdvancedFiltersButton
              value={advancedParsed.value}
              workspace={workspaceId}
              onApply={applyAdvanced}
            />
          )}
          {advancedParsed.error && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => applyAdvanced(EMPTY_CONTACT_ADVANCED)}
            >
              Limpar filtros inválidos
            </Button>
          )}
          <Button
            variant="outline"
            size="sm"
            onClick={async () => {
              try {
                const ids = await loadMatchingIds(5000);
                if (!ids.length) return toast.error("Nenhum contato para percorrer.");
                startFocusQueue(
                  "contacts",
                  ids,
                  `Contatos · ${ids.length.toLocaleString("pt-BR")}`,
                );
                toast.success(`Fila iniciada com ${ids.length} contato(s)`);
                navigate({ to: "/contacts/$id", params: { id: ids[0] } });
              } catch (e) {
                toast.error((e as Error).message);
              }
            }}
            disabled={isLoading || isFetching || isError || total === 0}
            title="Percorrer todos os contatos do filtro atual, um a um"
          >
            <Play className="mr-1.5 h-4 w-4" /> Iniciar fila
          </Button>
          <Can any={exportKeys}>
            <ExportMenuButton disabled={!canExport} onExport={(f) => exportData(f)} />
          </Can>
          <Can permission="techsales.contacts.create.own">
            <Button size="sm" onClick={() => setCreateOpen(true)}>
              <Plus className="mr-1.5 h-4 w-4" /> Criar contato
            </Button>
          </Can>
        </div>
      </div>

      <ViewsTabs views={VIEWS} active={activeView} onChange={setActiveView} />

      <div className="flex min-h-0 flex-1">
        <FiltersSidebar
          hasActiveFilters={hasActiveFilters}
          onClear={() => {
            setFilters(DEFAULT_FILTERS);
            applyAdvanced(EMPTY_CONTACT_ADVANCED);
          }}
        >
          <FilterGroup title="Etapa do ciclo" defaultOpen>
            {LIFECYCLE_STAGES.map((s) => (
              <CheckboxFilter
                key={s.value}
                label={s.label}
                dotClass={TONES[s.tone]?.dot}
                checked={filters.lifecycle.includes(s.value)}
                onChange={(v) =>
                  setFilters((f) => ({
                    ...f,
                    lifecycle: v
                      ? [...f.lifecycle, s.value]
                      : f.lifecycle.filter((x) => x !== s.value),
                  }))
                }
              />
            ))}
          </FilterGroup>

          <FilterGroup title="Responsável" defaultOpen>
            <DerivedFilterFields
              entity="contacts"
              value={filters.derived}
              onChange={(derived) => setFilters((f) => ({ ...f, derived }))}
            />
            <OwnerFilter
              value={{ ownerIds: filters.ownerIds, includeUnassigned: filters.includeUnassigned }}
              onChange={(v: OwnerFilterValue) =>
                setFilters((f) => ({
                  ...f,
                  ownerIds: v.ownerIds,
                  includeUnassigned: v.includeUnassigned,
                }))
              }
            />
          </FilterGroup>

          <FilterGroup title="Empresa">
            {companies.length === 0 ? (
              <p className="px-2 py-1 text-xs text-muted-foreground">Sem empresas</p>
            ) : (
              companies.slice(0, 30).map((c) => (
                <CheckboxFilter
                  key={c.id}
                  label={c.name}
                  checked={filters.companyIds.includes(c.id)}
                  onChange={(v) =>
                    setFilters((f) => ({
                      ...f,
                      companyIds: v
                        ? [...f.companyIds, c.id]
                        : f.companyIds.filter((x) => x !== c.id),
                    }))
                  }
                />
              ))
            )}
          </FilterGroup>

          <FilterGroup title="Data de criação">
            <DateRangeFilter
              value={{ preset: filters.createdPreset, custom: filters.createdCustom }}
              onChange={(v) =>
                setFilters((f) => ({
                  ...f,
                  createdPreset: v.preset,
                  createdCustom: v.custom ?? {},
                }))
              }
            />
          </FilterGroup>
        </FiltersSidebar>

        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex flex-wrap items-center gap-2 border-b px-3 py-2.5">
            <div className="relative max-w-sm flex-1">
              <Search className="absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar nome, email, telefone…"
                className="h-9 pl-8"
              />
            </div>

            {selectedIds.size > 0 && (
              <BulkActionBar
                count={selectedIds.size}
                onClear={clearSelection}
                totalMatching={total}
                onSelectAll={selectAllMatching}
                isSelectingAll={isSelectingAll}
              >
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-7"
                  onClick={() => {
                    const ids = Array.from(selectedIds);
                    if (!ids.length) return;
                    startFocusQueue(
                      "contacts",
                      ids,
                      `Contatos · ${ids.length.toLocaleString("pt-BR")}`,
                    );
                    toast.success(`Fila iniciada com ${ids.length} contato(s)`);
                    navigate({ to: "/contacts/$id", params: { id: ids[0] } });
                  }}
                >
                  <Play className="mr-1 h-3.5 w-3.5" /> Iniciar fila
                </Button>
                <Can any={exportKeys}>
                  <ExportMenuButton
                    variant="ghost"
                    label="Exportar selecionados"
                    disabled={!canExport}
                    onExport={async (f) => {
                      await exportData(f, Array.from(selectedIds));
                    }}
                  />
                </Can>
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-7"
                  onClick={() => setEnrichIds(Array.from(selectedIds))}
                >
                  <Sparkles className="mr-1 h-3.5 w-3.5" /> Enriquecer
                </Button>
                <Can any={["techsales.contacts.delete.workspace", "techsales.contacts.delete.own"]}>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-7 text-destructive hover:text-destructive"
                    onClick={bulkDelete}
                  >
                    Excluir
                  </Button>
                </Can>

                <Can permission="techsales.contacts.update.workspace">
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-7"
                    onClick={() => setBulkEditOpen(true)}
                  >
                    <Pencil className="mr-1 h-3.5 w-3.5" /> Editar em massa
                  </Button>
                </Can>
              </BulkActionBar>
            )}
            <div className="flex items-center gap-1.5">
              <ColumnsButton />
              <Button
                variant="outline"
                size="sm"
                disabled={!user?.id}
                onClick={async () => {
                  if (!user?.id) return;
                  const t = toast.loading("Vinculando contatos por domínio…");
                  const { data, error } = await supabase.rpc("link_contacts_by_email_domain", {
                    p_workspace: user.id,
                  });
                  toast.dismiss(t);
                  if (error) {
                    toast.error(error.message);
                    return;
                  }
                  const n = Number(data ?? 0);
                  toast.success(
                    n === 0
                      ? "Nenhum contato novo foi vinculado"
                      : `${n} contato${n === 1 ? "" : "s"} vinculado${n === 1 ? "" : "s"} à empresa pelo domínio`,
                  );
                  if (n > 0) qc.invalidateQueries({ queryKey: ["contacts"] });
                }}
              >
                <Link2 className="mr-1 h-3.5 w-3.5" /> Vincular por domínio
              </Button>
              <Can any={exportKeys}>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="outline" size="sm">
                      Ações <ChevronDown className="ml-1 h-3.5 w-3.5" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem
                      disabled={!canExport}
                      onSelect={() => void exportData("csv").catch((e) => toast.error(e.message))}
                    >
                      Exportar CSV
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      disabled={!canExport}
                      onSelect={() => void exportData("json").catch((e) => toast.error(e.message))}
                    >
                      Exportar JSON
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      disabled={!canExport}
                      onSelect={() => void exportData("xlsx").catch((e) => toast.error(e.message))}
                    >
                      Exportar Excel (XLSX)
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </Can>
            </div>
          </div>

          <div className="min-h-0 flex-1 overflow-auto">
            <table className="w-full border-separate border-spacing-0 text-sm">
              <thead className="sticky top-0 z-10 bg-muted/60 backdrop-blur">
                <tr className="text-left text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                  <th className="w-10 border-b px-3 py-2.5">
                    <HeaderCheckbox
                      allSelected={allSelected}
                      someSelected={someSelected}
                      onToggle={toggleAll}
                    />
                  </th>
                  <SortableColumns
                    keys={visibleColumns.map((col) => col.key)}
                    onReorder={reorderColumns}
                  >
                    {visibleColumns.map((col) => (
                      <SortableColumnHeader key={col.key} columnKey={col.key} label={col.label}>
                        {col.header ?? <Th className={col.headerClassName}>{col.label}</Th>}
                      </SortableColumnHeader>
                    ))}
                  </SortableColumns>
                  <th className="w-10 border-b px-3 py-2.5" />
                </tr>
              </thead>
              <tbody>
                {isLoading ? (
                  <tr>
                    <td
                      colSpan={visibleColumns.length + 2}
                      className="px-3 py-16 text-center text-sm text-muted-foreground"
                    >
                      Carregando contatos…
                    </td>
                  </tr>
                ) : isError ? (
                  <tr>
                    <td
                      colSpan={visibleColumns.length + 2}
                      className="px-3 py-16 text-center text-sm"
                    >
                      <p className="text-muted-foreground">
                        {listError instanceof Error
                          ? listError.message
                          : "Não foi possível carregar os contatos."}
                      </p>
                      <Button
                        variant="outline"
                        size="sm"
                        className="mt-3"
                        onClick={() => void refetch()}
                      >
                        Tentar novamente
                      </Button>
                    </td>
                  </tr>
                ) : rows.length === 0 ? (
                  <tr>
                    <td
                      colSpan={visibleColumns.length + 2}
                      className="px-3 py-16 text-center text-sm text-muted-foreground"
                    >
                      Nenhum contato encontrado com os filtros atuais.
                    </td>
                  </tr>
                ) : (
                  rows.map((c) => {
                    const checked = selectedIds.has(c.id);
                    return (
                      <tr
                        key={c.id}
                        className={cn(
                          "group h-12 border-b transition-colors hover:bg-primary/5",
                          checked && "bg-primary/5",
                        )}
                      >
                        <Td className="w-10">
                          <Checkbox
                            checked={checked}
                            onCheckedChange={() => toggleOne(c.id)}
                            onClick={(e) => e.stopPropagation()}
                          />
                        </Td>
                        {visibleColumns.map((col) => (
                          <Td key={col.key} className={col.className}>
                            {col.render(c)}
                          </Td>
                        ))}
                        <Td className="w-10">
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <Button
                                variant="ghost"
                                size="icon"
                                className="h-7 w-7 opacity-0 transition-opacity group-hover:opacity-100"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <MoreHorizontal className="h-4 w-4" />
                              </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end">
                              <DropdownMenuItem
                                onClick={() =>
                                  navigate({ to: "/contacts/$id", params: { id: c.id } })
                                }
                              >
                                Abrir
                              </DropdownMenuItem>
                              <Can permission="techsales.contacts.delete.workspace">
                                <DropdownMenuSeparator />
                                <DropdownMenuItem
                                  className="text-destructive focus:text-destructive"
                                  onClick={() => removeOne(c.id)}
                                >
                                  Excluir
                                </DropdownMenuItem>
                              </Can>
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </Td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          <Pagination
            page={page}
            pageSize={pageSize}
            total={total}
            setPage={setPage}
            setPageSize={setPageSize}
          />
        </div>

        <ColumnsEditor />
      </div>

      <BulkEditFieldsDialog
        open={bulkEditOpen}
        setOpen={setBulkEditOpen}
        entity="contacts"
        ids={Array.from(selectedIds)}
        entityLabel="contato(s)"
        onDone={() => {
          clearSelection();
          qc.invalidateQueries({ queryKey: ["contacts"] });
        }}
      />

      <BulkEnrichDialog
        open={!!enrichIds}
        onOpenChange={(o) => !o && setEnrichIds(null)}
        ids={enrichIds ?? []}
        entity="contact"
        onDone={() => qc.invalidateQueries({ queryKey: ["contacts"] })}
      />

      <CreateContactDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        onCreated={() => qc.invalidateQueries({ queryKey: ["contacts"] })}
      />
    </div>
  );
}
