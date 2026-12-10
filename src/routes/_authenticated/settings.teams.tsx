import { PEOPLE_STATUS_LABELS, type PeopleStatus } from "@/lib/people/people.functions";
import {
  useMemberPersonContext,
  MemberPersonLinkDialog,
  MEMBER_KIND_LABELS,
} from "@/components/teams/member-person-link-dialog";
import {
  MemberInviteIdentityBoundary,
  MemberLegacyAccountsBoundary,
} from "@/components/teams/member-person-compatibility";
import { MEMBER_PERSON_VIEW, type MemberIdentityKind } from "@/lib/people/member-links.functions";
import { SearchCreateField } from "@/components/ui/search-create-field";
import { Textarea } from "@/components/ui/textarea";
import { getPublicAppUrl } from "@/lib/app-url";
import { formatDateOnly, formatDateTime } from "@/lib/crm";
// Página /settings/teams — gestão unificada de usuários do workspace.
// Convite por link (token, tabela workspace_invites) + membros + reassign-on-remove.
import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState, FilterBar, PageHeader, RowSkeleton } from "@/components/techhire/ui";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Can } from "@/lib/access-control/use-permissions";
import { MEMBERS_MANAGE } from "@/lib/access-control/admin-permission-keys";
import { Input } from "@/components/ui/input";
import { EmailInput } from "@/components/ui/email-input";
import { PhoneInput } from "@/components/ui/phone-input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { toast } from "sonner";
import {
  Trash2,
  UserPlus,
  ShieldCheck,
  ShieldAlert,
  User as UserIcon,
  Users,
  Check,
  Mail,
  Crown,
  Pencil,
  Clock,
  Send,
  Copy,
  Link as LinkIcon,
  UserCheck,
  UserX,
  X,
  MoreHorizontal,
  ChevronLeft,
  ChevronRight,
  IdCard,
} from "lucide-react";
import { setWorkspaceMemberStatus } from "@/lib/integrations/hubspot-owners.functions";
import {
  listTeamMembers,
  listPendingTeamInvites,
  countAssignedToTeamMember,
  updateTeamMember,
  removeTeamMember,
  listWorkspaceJobRoles,
  listWorkspacePermissionSets,
  setMemberJobRoles,
  TEAM_ROLE_LABELS,
  type TeamRole,
} from "@/lib/teams.functions";
import {
  createWorkspaceInvite,
  resendWorkspaceInvite,
  revokeWorkspaceInvite,
  bulkRevokeInvalidWorkspaceInvites,
} from "@/lib/workspace-invites.functions";
import { Checkbox } from "@/components/ui/checkbox";
import { useEntitlements } from "@/lib/use-entitlements";
import { ENT, PLAN_LABELS } from "@/lib/entitlements";
import { confirmDialog } from "@/components/ui/confirm-dialog";
import { UnlinkedAccountsCard } from "@/components/teams/unlinked-accounts-card";
import { DeactivateMemberDialog } from "@/components/teams/deactivate-member-dialog";
import {
  filterTeamMembers,
  hasActiveTeamMemberFilters,
  paginateTeamMembers,
  parseTeamMembersSearch,
  toTeamMemberFilterState,
  type MemberRoleFilter,
  type MemberStatusFilter,
  type TeamMembersSearch,
} from "@/lib/teams/member-filters";

export const Route = createFileRoute("/_authenticated/settings/teams")({
  head: () => ({
    meta: [
      { title: "Membros | TechERP" },
      {
        name: "description",
        content: "Gerencie membros ativos, convites, papéis e permissões do workspace no TechERP.",
      },
      { property: "og:title", content: "Membros | TechERP" },
      {
        property: "og:description",
        content: "Gerencie membros ativos, convites, papéis e permissões do workspace no TechERP.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  validateSearch: parseTeamMembersSearch,
  component: UsersPage,
});

const ROLE_DESCRIPTIONS: Record<TeamRole, string> = {
  admin: "Acesso total: configurações, integrações, billing e gerenciamento de usuários.",
  manager: "Gestor de equipe: visualiza dados de todos os membros e gerencia pipelines.",
  member: "Acesso aos próprios registros (leads, contatos, negócios, atividades).",
};

const ROLE_ICONS: Record<TeamRole, typeof ShieldCheck> = {
  admin: ShieldCheck,
  manager: ShieldAlert,
  member: UserIcon,
};

const ROLE_PERMISSIONS: Array<{
  feature: string;
  admin: boolean;
  manager: boolean;
  member: boolean;
}> = [
  { feature: "Visualizar próprios registros", admin: true, manager: true, member: true },
  { feature: "Visualizar registros de toda a equipe", admin: true, manager: true, member: false },
  { feature: "Criar/editar pipelines e propriedades", admin: true, manager: true, member: false },
  { feature: "Convidar e remover usuários", admin: true, manager: false, member: false },
  { feature: "Gerenciar integrações e API keys", admin: true, manager: false, member: false },
  { feature: "Acessar logs de auditoria", admin: true, manager: false, member: false },
];

function initials(name: string, email: string) {
  const base = (name || email || "?").trim();
  const parts = base.split(/[\s@.]+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "?") + (parts[1]?.[0] ?? "")).toUpperCase();
}

function UsersPage() {
  const routeSearch = Route.useSearch();
  const navigate = Route.useNavigate();
  const queryClient = useQueryClient();
  const [activeTab, setActiveTab] = useState<"active" | "invites" | "roles">("active");
  const [inviteOpen, setInviteOpen] = useState(false);
  // Vínculo com TechPeople só é consultado sob demanda (ao convidar ou ao abrir o painel de um membro).
  const invitePolicy = useMemberPersonContext({}, inviteOpen, "invite-policy");
  const latestIdentity = useRef(invitePolicy.identity);
  latestIdentity.current = invitePolicy.identity;
  const [draftIdentity, setDraftIdentity] = useState(invitePolicy.identity);
  const [personLinkTarget, setPersonLinkTarget] = useState<string | null>(
    routeSearch.memberLinkUserId ?? null,
  );
  useEffect(() => {
    if (routeSearch.memberLinkUserId) setPersonLinkTarget(routeSearch.memberLinkUserId);
  }, [routeSearch.memberLinkUserId]);
  const closePersonLink = () => {
    setPersonLinkTarget(null);
    if (routeSearch.memberLinkUserId) {
      void navigate({
        search: (prev) => ({ ...prev, memberLinkUserId: undefined }),
        replace: true,
      });
    }
  };
  const canViewPersonLinks = invitePolicy.p.can(MEMBER_PERSON_VIEW);
  const listFn = useServerFn(listTeamMembers);
  const listInvitesFn = useServerFn(listPendingTeamInvites);
  const inviteFn = useServerFn(createWorkspaceInvite);
  const resendFn = useServerFn(resendWorkspaceInvite);
  const revokeFn = useServerFn(revokeWorkspaceInvite);
  const bulkRevokeInvalidFn = useServerFn(bulkRevokeInvalidWorkspaceInvites);
  const countAssignedFn = useServerFn(countAssignedToTeamMember);
  const updateMemberFn = useServerFn(updateTeamMember);
  const removeFn = useServerFn(removeTeamMember);
  const setStatusFn = useServerFn(setWorkspaceMemberStatus);
  const [statusBusy, setStatusBusy] = useState<string | null>(null);
  const [toDeactivate, setToDeactivate] = useState<(typeof rows)[number] | null>(null);
  const listRolesFn = useServerFn(listWorkspaceJobRoles);
  const listSetsFn = useServerFn(listWorkspacePermissionSets);
  const setMemberRolesFn = useServerFn(setMemberJobRoles);

  type Row = Awaited<ReturnType<typeof listTeamMembers>>[number];
  type RoleOption = Awaited<ReturnType<typeof listWorkspaceJobRoles>>[number];
  type SetOption = Awaited<ReturnType<typeof listWorkspacePermissionSets>>[number];
  type InviteRow = Awaited<ReturnType<typeof listPendingTeamInvites>>[number];

  const filters = useMemo(() => toTeamMemberFilterState(routeSearch), [routeSearch]);

  const {
    data: rows = [],
    isLoading: loading,
    isError: loadError,
    refetch,
  } = useQuery<Row[]>({
    queryKey: ["settings-teams", "members", filters.status],
    queryFn: () => listFn({ data: { status: filters.status } }),
  });

  const { data: invites = [], refetch: refetchInvites } = useQuery<InviteRow[]>({
    queryKey: ["settings-teams", "pending-invites"],
    queryFn: () => listInvitesFn(),
  });

  const { data: jobRoles = [] } = useQuery<RoleOption[]>({
    queryKey: ["settings-teams", "job-roles"],
    queryFn: () => listRolesFn(),
  });

  const { data: permissionSets = [] } = useQuery<SetOption[]>({
    queryKey: ["settings-teams", "permission-sets"],
    queryFn: () => listSetsFn(),
  });

  const [page, setPage] = useState(1);
  useEffect(() => {
    setPage(1);
  }, [filters.query, filters.status, filters.role, filters.set]);
  const updateSearch = (patch: Partial<TeamMembersSearch>) => {
    void navigate({
      search: (prev) => {
        const next: TeamMembersSearch = { ...prev, ...patch };
        if (!next.q) delete next.q;
        if (!next.status) delete next.status;
        if (!next.role) delete next.role;
        if (!next.set) delete next.set;
        if (!next.memberLinkUserId) delete next.memberLinkUserId;
        return next;
      },
      replace: true,
    });
  };
  const clearFilters = () => {
    void navigate({
      search: (prev) => (prev.memberLinkUserId ? { memberLinkUserId: prev.memberLinkUserId } : {}),
      replace: true,
    });
  };

  // invite dialog
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<TeamRole>("member");
  const [invitePermissionSetId, setInvitePermissionSetId] = useState<string>("");
  const [inviteJobRoleIds, setInviteJobRoleIds] = useState<string[]>([]);
  const [inviteKind, setInviteKind] = useState<MemberIdentityKind>("collaborator");
  const [invitePersonId, setInvitePersonId] = useState<string | null>(null);
  const [invitePersonLabel, setInvitePersonLabel] = useState("");
  const [invitePersonSearch, setInvitePersonSearch] = useState("");
  const [inviteSearchDebounced, setInviteSearchDebounced] = useState("");
  const [inviteReason, setInviteReason] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setInviteSearchDebounced(invitePersonSearch.trim()), 250);
    return () => clearTimeout(timer);
  }, [invitePersonSearch]);
  const invitePeople = useMemberPersonContext(
    { search: inviteSearchDebounced },
    inviteOpen && inviteKind === "collaborator",
    "invite-person-options",
  );
  const [inviting, setInviting] = useState(false);
  const [inviteUrl, setInviteUrl] = useState<string | null>(null);
  useEffect(() => {
    if (draftIdentity === invitePolicy.identity) return;
    setInviteOpen(false);
    setInviteUrl(null);
    setEmail("");
    setRole("member");
    setInvitePermissionSetId("");
    setInviteKind("collaborator");
    setInvitePersonId(null);
    setInvitePersonLabel("");
    setInvitePersonSearch("");
    setInviteReason("");
    setPersonLinkTarget(null);
    setDraftIdentity(invitePolicy.identity);
  }, [draftIdentity, invitePolicy.identity]);

  // remove dialog (with reassign)
  const [toRemove, setToRemove] = useState<Row | null>(null);
  const { data: activeCandidatesRows } = useQuery<Row[]>({
    queryKey: ["settings-teams", "members", "active"],
    queryFn: () => listFn({ data: { status: "active" } }),
    enabled: !!toRemove && filters.status === "inactive",
  });
  const [reassignTo, setReassignTo] = useState<string>("__none__");
  const [assignedInfo, setAssignedInfo] = useState<{
    counts: Record<string, number>;
    total: number;
  } | null>(null);
  const [assignedLoading, setAssignedLoading] = useState(false);
  const [removing, setRemoving] = useState(false);

  useEffect(() => {
    if (!toRemove) {
      setAssignedInfo(null);
      setReassignTo("__none__");
      return;
    }
    let alive = true;
    setAssignedLoading(true);
    countAssignedFn({ data: { member_user_id: toRemove.user_id } })
      .then((r) => {
        if (alive) setAssignedInfo(r);
      })
      .catch(() => {
        if (alive) setAssignedInfo({ counts: {}, total: 0 });
      })
      .finally(() => {
        if (alive) setAssignedLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [toRemove, countAssignedFn]);

  // edit dialog
  const [editing, setEditing] = useState<Row | null>(null);
  const [editName, setEditName] = useState("");
  const [editPhone, setEditPhone] = useState("");
  const [editRole, setEditRole] = useState<TeamRole>("member");
  const [savingEdit, setSavingEdit] = useState(false);

  // roles dialog
  const [rolesDialog, setRolesDialog] = useState<Row | null>(null);
  const [primaryRoleId, setPrimaryRoleId] = useState<string | null>(null);
  const [extraRoleIds, setExtraRoleIds] = useState<string[]>([]);
  const [extraSetIds, setExtraSetIds] = useState<string[]>([]);
  const [savingRoles, setSavingRoles] = useState(false);

  const openRolesDialog = (r: Row) => {
    setRolesDialog(r);
    setPrimaryRoleId(r.primary_role_id ?? null);
    setExtraRoleIds(r.role_ids ?? []);
    setExtraSetIds(r.extra_set_ids ?? []);
  };

  const closeRolesDialog = () => {
    setRolesDialog(null);
    setPrimaryRoleId(null);
    setExtraRoleIds([]);
    setExtraSetIds([]);
  };

  const handleSaveRoles = async () => {
    if (!rolesDialog) return;
    setSavingRoles(true);
    try {
      await setMemberRolesFn({
        data: {
          member_user_id: rolesDialog.user_id,
          primary_role_id: primaryRoleId,
          extra_role_ids: extraRoleIds,
          extra_set_ids: extraSetIds,
        },
      });
      toast.success("Cargos atualizados");
      closeRolesDialog();
      await refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Erro ao salvar cargos");
    } finally {
      setSavingRoles(false);
    }
  };

  const openEdit = (r: Row) => {
    setEditing(r);
    setEditName(r.full_name || "");
    setEditPhone(r.phone || "");
    setEditRole(r.role);
  };

  const canSaveEdit = editName.trim().length >= 2 && editPhone.trim().length >= 8;

  const handleSaveEdit = async () => {
    if (!editing || !canSaveEdit) return;
    setSavingEdit(true);
    try {
      await updateMemberFn({
        data: {
          member_user_id: editing.user_id,
          full_name: editName.trim(),
          phone: editPhone.trim(),
          role: editRole,
        },
      });
      toast.success("Usuário atualizado");
      setEditing(null);
      await refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Erro ao salvar");
    } finally {
      setSavingEdit(false);
    }
  };

  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: ["settings-teams", "members"] });
    await Promise.all([refetch(), refetchInvites()]);
  };

  const handleReactivate = async (r: Row) => {
    setStatusBusy(r.user_id);
    try {
      await setStatusFn({ data: { userId: r.user_id, status: "active" } });
      await refresh();
      toast.success("Usuário reativado");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Erro ao reativar usuário");
    } finally {
      setStatusBusy(null);
    }
  };

  const visibleRows = useMemo(() => {
    if (filters.status === "active") return rows.filter((r) => r.status === "active");
    if (filters.status === "inactive") return rows.filter((r) => r.status === "inactive");
    return rows;
  }, [rows, filters.status]);

  const activeRows = useMemo(() => {
    if (filters.status === "inactive") {
      return (activeCandidatesRows ?? []).filter((r) => r.status === "active");
    }
    return rows.filter((r) => r.status === "active");
  }, [filters.status, activeCandidatesRows, rows]);
  const cachedActiveRows =
    filters.status === "inactive"
      ? queryClient.getQueryData<Row[]>(["settings-teams", "members", "active"])
      : undefined;
  const knownActiveCount =
    filters.status === "inactive"
      ? cachedActiveRows
        ? cachedActiveRows.filter((r) => r.status === "active").length
        : null
      : activeRows.length;
  const inactiveCount = useMemo(
    () => visibleRows.filter((r) => r.status === "inactive").length,
    [visibleRows],
  );

  const jobRoleNameById = useMemo(() => new Map(jobRoles.map((j) => [j.id, j.name])), [jobRoles]);
  const permissionSetNameById = useMemo(
    () => new Map(permissionSets.map((s) => [s.id, s.name])),
    [permissionSets],
  );
  const filterablePermissionSets = useMemo(() => {
    const assignedIds = new Set<string>();
    for (const r of visibleRows) {
      for (const id of r.extra_set_ids) assignedIds.add(id);
    }
    return permissionSets.filter((s) => s.module !== "__bundle__" || assignedIds.has(s.id));
  }, [permissionSets, visibleRows]);

  const filtered = useMemo(() => {
    return filterTeamMembers(visibleRows, filters);
  }, [visibleRows, filters]);

  const paginated = useMemo(() => paginateTeamMembers(filtered, page), [filtered, page]);
  const hasFilters = hasActiveTeamMemberFilters(filters);
  const hasClientFilters =
    filters.query.trim().length > 0 || filters.role !== "all" || filters.set !== "all";

  const setSelectValue =
    filters.set === "all" ||
    filters.set === "__none__" ||
    filterablePermissionSets.some((s) => s.id === filters.set)
      ? filters.set
      : "all";

  // Limite de usuários do plano.
  const ents = useEntitlements();
  const usersInfo = ents.info(ENT.USERS_MAX);
  const usersLimit: number | null = usersInfo.limit;
  const usersUsed = knownActiveCount;
  const atLimit = usersLimit !== null && usersUsed !== null && usersUsed >= usersLimit;

  const identityReady =
    !!invitePolicy.current && typeof invitePolicy.current.policyRequired === "boolean";
  const legacyInviteAllowed =
    invitePolicy.sessionReady &&
    !invitePolicy.readOnly &&
    invitePolicy.p.can("system.members.manage.workspace") &&
    !invitePolicy.p.can(MEMBER_PERSON_VIEW);
  const inviteIdentityReady =
    legacyInviteAllowed ||
    (identityReady &&
      (inviteKind === "collaborator"
        ? !invitePolicy.current!.policyRequired || !!invitePersonId
        : inviteReason.trim().length >= 10));
  const canInvite =
    invitePolicy.sessionReady &&
    !invitePolicy.readOnly &&
    !atLimit &&
    email.trim().length > 0 &&
    invitePermissionSetId.length > 0 &&
    inviteIdentityReady;

  const handleInvite = async () => {
    if (!canInvite) return;
    const openingIdentity = invitePolicy.identity;
    setInviting(true);
    try {
      const res = await inviteFn({
        data: {
          email: email.trim(),
          role,
          permission_set_id: invitePermissionSetId,
          job_role_ids: inviteJobRoleIds,
          person_id: !legacyInviteAllowed && inviteKind === "collaborator" ? invitePersonId : null,
          member_identity_kind: legacyInviteAllowed ? "collaborator" : inviteKind,
          member_identity_reason:
            legacyInviteAllowed || inviteKind === "collaborator" ? null : inviteReason.trim(),
          redirect_origin: getPublicAppUrl(),
        },
      });
      if (latestIdentity.current !== openingIdentity) return;
      setInviteUrl(res.url);
      toast.success("Convite criado", {
        description: `${email.trim()} receberá um e-mail com o link de acesso.`,
      });
      setEmail("");
      setRole("member");
      setInvitePermissionSetId("");
      setInviteJobRoleIds([]);
      setInviteKind("collaborator");
      setInvitePersonId(null);
      setInvitePersonLabel("");
      setInvitePersonSearch("");
      setInviteReason("");
      await refresh();
    } catch (e) {
      if (latestIdentity.current === openingIdentity)
        toast.error(e instanceof Error ? e.message : "Erro ao convidar");
    } finally {
      if (latestIdentity.current === openingIdentity) setInviting(false);
    }
  };

  const closeInviteDialog = () => {
    setInviteOpen(false);
    setInviteUrl(null);
    setInviteKind("collaborator");
    setInvitePersonId(null);
    setInvitePersonLabel("");
    setInvitePersonSearch("");
    setInviteReason("");
  };

  const handleCopyInviteUrl = async () => {
    if (!inviteUrl) return;
    try {
      await navigator.clipboard.writeText(inviteUrl);
      toast.success("Link copiado");
    } catch {
      toast.error("Não foi possível copiar");
    }
  };

  const handleResendInvite = async (inviteId: string) => {
    try {
      await resendFn({
        data: {
          invite_id: inviteId,
          redirect_origin: getPublicAppUrl(),
        },
      });
      toast.success("Convite reenviado");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Erro ao reenviar");
    }
  };

  const handleRevokeInvite = async (inviteId: string) => {
    try {
      await revokeFn({ data: { invite_id: inviteId } });
      await refetchInvites();
      toast.success("Convite revogado");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Erro ao revogar");
    }
  };

  const handleRemove = async () => {
    if (!toRemove) return;
    setRemoving(true);
    try {
      const reassign = reassignTo === "__none__" ? null : reassignTo;
      const res = await removeFn({
        data: { member_user_id: toRemove.user_id, reassign_to: reassign },
      });
      await refresh();
      if (res.reassigned > 0) {
        toast.success(
          reassign
            ? `Usuário removido. ${res.reassigned} registro(s) reatribuído(s).`
            : `Usuário removido. ${res.reassigned} registro(s) ficaram sem proprietário.`,
        );
      } else {
        toast.success("Usuário removido");
      }
    } catch (e) {
      toast.error(
        e instanceof Error && e.message.trim().length > 0
          ? e.message
          : "Não foi possível remover o usuário.",
      );
    } finally {
      setRemoving(false);
      setToRemove(null);
    }
  };

  const reassignCandidates = useMemo(
    () => activeRows.filter((r) => r.user_id !== toRemove?.user_id),
    [activeRows, toRemove],
  );

  const membersSummary = loading
    ? filters.status === "inactive"
      ? "Carregando membros inativos…"
      : filters.status === "all"
        ? "Carregando membros…"
        : "Carregando membros ativos…"
    : filters.status === "inactive"
      ? `${visibleRows.length} ${visibleRows.length === 1 ? "membro inativo" : "membros inativos"}`
      : filters.status === "all"
        ? `${visibleRows.length} ${visibleRows.length === 1 ? "membro" : "membros"} (${activeRows.length} ${activeRows.length === 1 ? "ativo" : "ativos"}, ${inactiveCount} ${inactiveCount === 1 ? "inativo" : "inativos"})`
        : `${visibleRows.length} ${visibleRows.length === 1 ? "membro ativo" : "membros ativos"}`;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Membros"
        descriptionLive
        description={
          <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1">
            <span>{membersSummary}</span>
            {usersLimit !== null && usersUsed !== null && (
              <span className={atLimit ? "text-destructive" : "text-muted-foreground"}>
                · {usersUsed} de {usersLimit} ({PLAN_LABELS[ents.plan]})
                {atLimit && (
                  <>
                    {" · "}
                    <Link to="/settings/billing" className="underline underline-offset-2">
                      Fazer upgrade
                    </Link>
                  </>
                )}
              </span>
            )}
          </span>
        }
        primaryAction={
          <Dialog
            open={inviteOpen && draftIdentity === invitePolicy.identity}
            onOpenChange={(o) => {
              if (!o) closeInviteDialog();
              else setInviteOpen(true);
            }}
          >
            <Can any={MEMBERS_MANAGE}>
              <DialogTrigger asChild>
                <Button
                  disabled={atLimit}
                  title={atLimit ? "Limite de usuários do plano atingido" : undefined}
                >
                  <UserPlus className="h-4 w-4 mr-2" />
                  Convidar membro
                </Button>
              </DialogTrigger>
            </Can>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Convidar membro</DialogTitle>
                <DialogDescription>
                  Um e-mail com link seguro (válido por 14 dias) será enviado. O usuário completa
                  nome, telefone e senha ao aceitar.
                </DialogDescription>
              </DialogHeader>
              {!inviteUrl ? (
                <>
                  <div className="space-y-3 py-2">
                    <div className="space-y-1.5">
                      <Label htmlFor="invite-email">
                        E-mail <span className="text-destructive">*</span>
                      </Label>
                      <EmailInput
                        id="invite-email"
                        placeholder="pessoa@empresa.com"
                        required
                        value={email}
                        onChange={setEmail}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="invite-role">Papel</Label>
                      <Select value={role} onValueChange={(v) => setRole(v as TeamRole)}>
                        <SelectTrigger id="invite-role">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {(Object.keys(TEAM_ROLE_LABELS) as TeamRole[]).map((k) => {
                            const Icon = ROLE_ICONS[k];
                            return (
                              <SelectItem key={k} value={k}>
                                <div className="flex items-center gap-2">
                                  <Icon className="h-4 w-4 text-muted-foreground" />
                                  <span>{TEAM_ROLE_LABELS[k]}</span>
                                </div>
                              </SelectItem>
                            );
                          })}
                        </SelectContent>
                      </Select>
                      <p className="text-xs text-muted-foreground pt-1">
                        {ROLE_DESCRIPTIONS[role]}
                      </p>
                    </div>
                    <MemberInviteIdentityBoundary
                      allowed={invitePolicy.allowed}
                      legacyAllowed={legacyInviteAllowed}
                      isError={invitePolicy.q.isError}
                      ready={identityReady}
                    >
                      <>
                        <div className="space-y-1.5">
                          <Label htmlFor="invite-member-kind">Tipo de usuário</Label>
                          <Select
                            value={inviteKind}
                            onValueChange={(value) => {
                              setInviteKind(value as MemberIdentityKind);
                              setInvitePersonId(null);
                              setInvitePersonLabel("");
                            }}
                            disabled={inviting}
                          >
                            <SelectTrigger id="invite-member-kind">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              {Object.entries(MEMBER_KIND_LABELS).map(([value, label]) => (
                                <SelectItem key={value} value={value}>
                                  {label}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>
                        {inviteKind === "collaborator" ? (
                          <div className="space-y-1.5">
                            <Label htmlFor="invite-person-link">
                              Pessoa no TechPeople
                              {invitePolicy.current?.policyRequired
                                ? " *"
                                : " (opcional neste workspace)"}
                            </Label>
                            <SearchCreateField
                              id="invite-person-link"
                              label="Pessoa"
                              text={invitePersonId ? invitePersonLabel : invitePersonSearch}
                              selectedId={invitePersonId}
                              options={(invitePeople.current?.people ?? []).map((person) => ({
                                id: person.id,
                                label: person.label,
                                hint:
                                  PEOPLE_STATUS_LABELS[person.status as PeopleStatus] ??
                                  "Situação não informada",
                              }))}
                              loading={invitePeople.q.isFetching}
                              searched={!!invitePeople.current}
                              disabled={inviting || !invitePeople.allowed}
                              error={
                                invitePeople.q.isError ? "Não foi possível buscar pessoas." : null
                              }
                              onTextChange={(value) => {
                                setInvitePersonSearch(value);
                                setInvitePersonId(null);
                                setInvitePersonLabel("");
                              }}
                              onPick={(option) => {
                                setInvitePersonId(option.id);
                                setInvitePersonLabel(option.label);
                                setInvitePersonSearch("");
                              }}
                              onClear={() => {
                                setInvitePersonId(null);
                                setInvitePersonLabel("");
                                setInvitePersonSearch("");
                              }}
                              onRetry={() => void invitePeople.q.refetch()}
                            />
                            {invitePolicy.p.canAny([
                              "techpeople.people.create.workspace",
                              "techpeople.people.create.own",
                            ]) && (
                              <Button asChild variant="link" size="sm" className="px-0">
                                <Link
                                  to="/people"
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  search={{ view: "table", create: true }}
                                >
                                  Cadastrar pessoa no TechPeople em outra aba
                                </Link>
                              </Button>
                            )}
                            <p className="text-xs text-muted-foreground">
                              A pessoa deve ser escolhida explicitamente. O convite não vincula por
                              nome ou e-mail semelhante.
                            </p>
                          </div>
                        ) : (
                          <div className="space-y-1.5">
                            <Label htmlFor="invite-identity-reason">
                              Justificativa da exceção *
                            </Label>
                            <Textarea
                              id="invite-identity-reason"
                              value={inviteReason}
                              disabled={inviting}
                              maxLength={1000}
                              onChange={(event) => setInviteReason(event.target.value)}
                              placeholder="Informe a finalidade do usuário externo ou da conta técnica (mínimo 10 caracteres)."
                            />
                          </div>
                        )}
                      </>
                    </MemberInviteIdentityBoundary>
                    <div className="space-y-1.5">
                      <Label htmlFor="invite-permission-set">
                        Conjunto de permissões <span className="text-destructive">*</span>
                      </Label>
                      <Select
                        value={invitePermissionSetId}
                        onValueChange={setInvitePermissionSetId}
                      >
                        <SelectTrigger id="invite-permission-set">
                          <SelectValue placeholder="Selecione um conjunto" />
                        </SelectTrigger>
                        <SelectContent>
                          {permissionSets
                            .filter((s) => s.module !== "__bundle__")
                            .map((s) => (
                              <SelectItem key={s.id} value={s.id}>
                                <div className="flex flex-col">
                                  <span>{s.name}</span>
                                  <span className="text-[11px] text-muted-foreground">
                                    {s.module}
                                    {s.is_system ? " • padrão" : ""}
                                  </span>
                                </div>
                              </SelectItem>
                            ))}
                        </SelectContent>
                      </Select>
                      <p className="text-xs text-muted-foreground pt-1">
                        Define o que o usuário poderá ver e fazer ao aceitar o convite. Para dar o
                        acesso de um cargo (ex.: Desenvolvedor), use o campo Cargo.
                      </p>
                    </div>
                    <fieldset className="space-y-1.5">
                      <legend className="text-sm font-medium">Cargo (opcional)</legend>
                      {jobRoles.length === 0 ? (
                        <p className="text-xs text-muted-foreground">
                          Nenhum cargo cadastrado neste workspace.
                        </p>
                      ) : (
                        <div className="max-h-40 space-y-1 overflow-y-auto rounded-md border border-border p-2">
                          {jobRoles.map((j) => {
                            const checked = inviteJobRoleIds.includes(j.id);
                            return (
                              <label
                                key={j.id}
                                className="flex cursor-pointer items-center gap-2 text-sm"
                              >
                                <Checkbox
                                  checked={checked}
                                  onCheckedChange={(v) =>
                                    setInviteJobRoleIds((prev) =>
                                      v ? [...prev, j.id] : prev.filter((x) => x !== j.id),
                                    )
                                  }
                                  aria-label={`Cargo ${j.name}`}
                                />
                                <span className="min-w-0 truncate">{j.name}</span>
                              </label>
                            );
                          })}
                        </div>
                      )}
                      <p className="text-xs text-muted-foreground">
                        A pessoa recebe os cargos marcados ao aceitar o convite.
                      </p>
                    </fieldset>
                  </div>

                  <DialogFooter>
                    <Button variant="ghost" onClick={closeInviteDialog}>
                      Cancelar
                    </Button>
                    <Button onClick={handleInvite} disabled={inviting || !canInvite}>
                      <Mail className="h-4 w-4 mr-2" />
                      {inviting ? "Enviando…" : "Enviar convite"}
                    </Button>
                  </DialogFooter>
                </>
              ) : (
                <>
                  <div className="space-y-3 py-2">
                    <div className="rounded-md border bg-muted/30 p-3 space-y-2">
                      <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground uppercase tracking-wide">
                        <LinkIcon className="h-3.5 w-3.5" />
                        Link do convite (válido 14 dias)
                      </div>
                      <div className="flex items-center gap-2">
                        <Input value={inviteUrl} readOnly className="text-xs" />
                        <Button
                          type="button"
                          size="icon"
                          variant="outline"
                          onClick={handleCopyInviteUrl}
                          aria-label="Copiar link"
                        >
                          <Copy className="h-4 w-4" />
                        </Button>
                      </div>
                      <p className="text-xs text-muted-foreground">
                        O e-mail já foi enviado. Você também pode compartilhar este link por outro
                        canal.
                      </p>
                    </div>
                  </div>
                  <DialogFooter>
                    <Button onClick={closeInviteDialog}>Concluir</Button>
                  </DialogFooter>
                </>
              )}
            </DialogContent>
          </Dialog>
        }
      />

      <Tabs
        value={activeTab}
        onValueChange={(v) => setActiveTab(v as "active" | "invites" | "roles")}
        className="space-y-4"
      >
        <TabsList>
          <TabsTrigger value="active" className="gap-2">
            Membros
            {!loading && (
              <Badge variant="secondary" className="h-5 px-1.5 text-[11px]">
                {visibleRows.length}
              </Badge>
            )}
          </TabsTrigger>
          <TabsTrigger value="invites" className="gap-2">
            Convites pendentes
            {invites.length > 0 && (
              <Badge variant="secondary" className="h-5 px-1.5 text-[11px]">
                {invites.length}
              </Badge>
            )}
          </TabsTrigger>
          <TabsTrigger value="roles">Papéis e contas</TabsTrigger>
        </TabsList>

        {/* Active members tab */}
        <TabsContent value="active" className="space-y-4">
          <FilterBar
            search={{
              value: filters.query,
              onChange: (v) => updateSearch({ q: v || undefined }),
              placeholder: "Buscar nome ou e-mail…",
            }}
            chips={
              <>
                <Select
                  value={filters.status}
                  onValueChange={(v) =>
                    updateSearch({
                      status:
                        v === "active" ? undefined : (v as Exclude<MemberStatusFilter, "active">),
                    })
                  }
                >
                  <SelectTrigger className="w-[145px]" aria-label="Mostrar inativos">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="active">Ativos</SelectItem>
                    <SelectItem value="inactive">Inativos</SelectItem>
                    <SelectItem value="all">Todos</SelectItem>
                  </SelectContent>
                </Select>

                <Select
                  value={filters.role}
                  onValueChange={(v) =>
                    updateSearch({
                      role: v === "all" ? undefined : (v as Exclude<MemberRoleFilter, "all">),
                    })
                  }
                >
                  <SelectTrigger className="w-[155px]" aria-label="Filtrar por papel">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">Todos os papéis</SelectItem>
                    {(Object.keys(TEAM_ROLE_LABELS) as TeamRole[]).map((k) => (
                      <SelectItem key={k} value={k}>
                        {TEAM_ROLE_LABELS[k]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>

                <Select
                  value={setSelectValue}
                  onValueChange={(v) => updateSearch({ set: v === "all" ? undefined : v })}
                >
                  <SelectTrigger
                    className="w-[205px]"
                    aria-label="Filtrar por perfil de permissões"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="max-h-72">
                    <SelectItem value="all">Todos os perfis</SelectItem>
                    <SelectItem value="__none__">Sem perfil</SelectItem>
                    {filterablePermissionSets.map((s) => (
                      <SelectItem key={s.id} value={s.id}>
                        {s.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </>
            }
            actions={
              hasFilters ? (
                <Button variant="ghost" size="sm" onClick={clearFilters}>
                  <X className="h-3.5 w-3.5 mr-1" />
                  Limpar filtros
                </Button>
              ) : null
            }
          />

          <div className="rounded-lg border border-border-subtle bg-surface-2 overflow-hidden">
            {loadError ? (
              <div role="alert" className="p-8 text-center space-y-3">
                <p className="text-sm font-medium">
                  {filters.status === "inactive"
                    ? "Não foi possível carregar os membros inativos."
                    : filters.status === "all"
                      ? "Não foi possível carregar os membros."
                      : "Não foi possível carregar os membros ativos."}
                </p>
                <p className="text-xs text-muted-foreground">
                  Verifique sua conexão ou tente novamente em instantes.
                </p>
                <Button variant="outline" size="sm" onClick={() => void refetch()}>
                  Tentar novamente
                </Button>
              </div>
            ) : loading ? (
              <div className="divide-y divide-border-subtle p-4 space-y-2">
                {Array.from({ length: 6 }, (_, idx) => (
                  <RowSkeleton key={idx} />
                ))}
              </div>
            ) : paginated.total === 0 ? (
              <div className="p-6">
                <EmptyState
                  icon={Users}
                  title={
                    visibleRows.length > 0 && hasClientFilters
                      ? "Nenhum membro corresponde aos filtros"
                      : filters.status === "inactive"
                        ? "Nenhum membro inativo"
                        : filters.status === "all"
                          ? "Nenhum membro encontrado"
                          : "Nenhum membro ativo encontrado"
                  }
                  description={
                    visibleRows.length > 0 && hasClientFilters
                      ? "Ajuste a busca ou limpe os filtros para ver os membros desta lista."
                      : filters.status === "inactive"
                        ? "Contas desativadas aparecem aqui e podem ser reativadas quando necessário."
                        : "Convide pessoas para começar a colaborar neste workspace."
                  }
                  action={
                    visibleRows.length > 0 && hasClientFilters ? (
                      <Button variant="outline" size="sm" onClick={clearFilters}>
                        <X className="h-3.5 w-3.5 mr-1" />
                        Limpar filtros
                      </Button>
                    ) : filters.status === "inactive" ? (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => updateSearch({ status: undefined })}
                      >
                        Ver membros ativos
                      </Button>
                    ) : undefined
                  }
                />
              </div>
            ) : (
              <>
                <Table>
                  <TableHeader>
                    <TableRow className="bg-surface-1 hover:bg-surface-1">
                      <TableHead>Membro</TableHead>
                      <TableHead>Papel e situação</TableHead>
                      <TableHead>Cargo e perfil</TableHead>
                      <TableHead className="whitespace-nowrap">Membro desde</TableHead>
                      <TableHead className="w-[52px]">
                        <span className="sr-only">Ações</span>
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {paginated.items.map((r) => {
                      const primaryRoleName = r.primary_role_id
                        ? (jobRoleNameById.get(r.primary_role_id) ?? "Cargo atribuído")
                        : r.role_ids.length > 0
                          ? `${r.role_ids.length} cargo(s)`
                          : null;
                      const firstSetName = r.extra_set_ids[0]
                        ? permissionSetNameById.get(r.extra_set_ids[0])
                        : null;
                      const extraSetLabel =
                        r.extra_set_ids.length === 0
                          ? null
                          : r.extra_set_ids.length === 1 && firstSetName
                            ? firstSetName
                            : firstSetName
                              ? `${firstSetName} +${r.extra_set_ids.length - 1}`
                              : `${r.extra_set_ids.length} perfil(is)`;
                      const isPendingInvite = r.pending && !r.is_owner;
                      const isInactive = r.status === "inactive";
                      return (
                        <TableRow key={r.user_id} className="group">
                          <TableCell className="py-3.5">
                            <div className="flex items-center gap-3 min-w-0">
                              <Avatar className="h-9 w-9 shrink-0">
                                <AvatarFallback className="text-xs font-medium bg-surface-sunken text-foreground">
                                  {initials(r.full_name, r.email)}
                                </AvatarFallback>
                              </Avatar>
                              <div className="min-w-0">
                                <div className="flex items-center gap-2 min-w-0">
                                  <span className="text-sm font-medium text-foreground truncate">
                                    {r.full_name || "(sem nome)"}
                                  </span>
                                  {r.is_owner && (
                                    <Badge
                                      variant="secondary"
                                      className="gap-1 shrink-0 text-[11px]"
                                    >
                                      <Crown className="h-3 w-3" />
                                      Você
                                    </Badge>
                                  )}
                                  {isInactive && (
                                    <Badge
                                      variant="outline"
                                      className="shrink-0 text-[11px] text-muted-foreground"
                                    >
                                      Inativo
                                    </Badge>
                                  )}
                                </div>
                                <p className="text-xs text-muted-foreground truncate">
                                  {r.email || "—"}
                                </p>
                              </div>
                            </div>
                          </TableCell>
                          <TableCell className="py-3.5">
                            <div className="space-y-0.5">
                              <div className="text-sm font-medium text-foreground">
                                {TEAM_ROLE_LABELS[r.role]}
                              </div>
                              <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                                <span
                                  className={`h-1.5 w-1.5 rounded-full shrink-0 ${
                                    isInactive
                                      ? "bg-muted-foreground/60"
                                      : isPendingInvite
                                        ? "bg-warning"
                                        : "bg-status-open"
                                  }`}
                                  aria-hidden="true"
                                />
                                <span>
                                  {isInactive
                                    ? "Inativo"
                                    : isPendingInvite
                                      ? "Convite pendente"
                                      : "Ativo"}
                                </span>
                              </div>
                            </div>
                          </TableCell>
                          <TableCell className="py-3.5">
                            <button
                              type="button"
                              onClick={() => openRolesDialog(r)}
                              className="text-left group/role focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-sm"
                            >
                              <span className="block text-sm text-foreground group-hover/role:text-primary group-hover/role:underline underline-offset-2">
                                {primaryRoleName ?? "Sem cargo"}
                              </span>
                              {extraSetLabel && (
                                <span className="block text-xs text-muted-foreground truncate max-w-[240px]">
                                  {extraSetLabel}
                                </span>
                              )}
                            </button>
                          </TableCell>
                          <TableCell className="py-3.5 text-sm text-muted-foreground whitespace-nowrap tabular-nums">
                            {r.created_at ? formatDateOnly(r.created_at) : "—"}
                          </TableCell>
                          <TableCell className="py-3.5 text-right">
                            <DropdownMenu>
                              <DropdownMenuTrigger asChild>
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  aria-label={`Ações para ${r.full_name || r.email || "membro"}`}
                                >
                                  <MoreHorizontal className="h-4 w-4" />
                                </Button>
                              </DropdownMenuTrigger>
                              <DropdownMenuContent align="end" className="w-52">
                                <DropdownMenuItem onSelect={() => openEdit(r)}>
                                  <Pencil className="mr-2 h-4 w-4" />
                                  Editar dados e papel
                                </DropdownMenuItem>
                                <DropdownMenuItem onSelect={() => openRolesDialog(r)}>
                                  <ShieldCheck className="mr-2 h-4 w-4" />
                                  Cargos e perfis
                                </DropdownMenuItem>
                                {canViewPersonLinks && (
                                  <DropdownMenuItem onSelect={() => setPersonLinkTarget(r.user_id)}>
                                    <IdCard className="mr-2 h-4 w-4" />
                                    Pessoa no TechPeople…
                                  </DropdownMenuItem>
                                )}
                                {!r.is_owner && (
                                  <>
                                    <DropdownMenuSeparator />
                                    {isInactive ? (
                                      <DropdownMenuItem
                                        disabled={statusBusy === r.user_id}
                                        onSelect={() => void handleReactivate(r)}
                                      >
                                        <UserCheck className="mr-2 h-4 w-4" />
                                        Reativar
                                      </DropdownMenuItem>
                                    ) : (
                                      <DropdownMenuItem onSelect={() => setToDeactivate(r)}>
                                        <UserX className="mr-2 h-4 w-4" />
                                        Desativar usuário
                                      </DropdownMenuItem>
                                    )}
                                    <DropdownMenuItem
                                      onSelect={() => setToRemove(r)}
                                      className="text-destructive focus:text-destructive"
                                    >
                                      <Trash2 className="mr-2 h-4 w-4" />
                                      Remover do workspace
                                    </DropdownMenuItem>
                                  </>
                                )}
                              </DropdownMenuContent>
                            </DropdownMenu>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border-subtle bg-surface-1 px-4 py-2.5 text-xs text-muted-foreground">
                  <span aria-live="polite">
                    Mostrando {paginated.start}–{paginated.end} de {paginated.total}
                    {paginated.total !== visibleRows.length
                      ? filters.status === "inactive"
                        ? ` (${visibleRows.length} inativos no total)`
                        : filters.status === "all"
                          ? ` (${visibleRows.length} no total)`
                          : ` (${visibleRows.length} ativos no total)`
                      : ""}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={paginated.page <= 1}
                      onClick={() => setPage((p) => Math.max(1, p - 1))}
                    >
                      <ChevronLeft className="h-3.5 w-3.5 mr-1" />
                      Anterior
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={paginated.page >= paginated.totalPages}
                      onClick={() => setPage((p) => Math.min(paginated.totalPages, p + 1))}
                    >
                      Próxima
                      <ChevronRight className="h-3.5 w-3.5 ml-1" />
                    </Button>
                  </div>
                </div>
              </>
            )}
          </div>
        </TabsContent>

        {/* Pending invites tab */}
        <TabsContent value="invites" className="space-y-4">
          {invites.length === 0 ? (
            <EmptyState
              icon={Mail}
              title="Nenhum convite pendente"
              description="Todos os convites enviados já foram aceitos ou revogados."
            />
          ) : (
            <Card>
              <CardHeader className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3 space-y-0">
                <div>
                  <CardTitle className="text-base flex items-center gap-2">
                    <Clock className="h-4 w-4 text-warning" />
                    Convites pendentes ({invites.length})
                  </CardTitle>
                  <CardDescription>
                    Convites por link que ainda não foram aceitos. Expiram em 14 dias após o envio.
                  </CardDescription>
                </div>
                {invites.some((i) => !i.permission_set_id) && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={async () => {
                      if (
                        !(await confirmDialog(
                          "Revogar todos os convites pendentes sem conjunto de permissões?",
                        ))
                      )
                        return;
                      try {
                        const res = await bulkRevokeInvalidFn();
                        await refetchInvites();
                        toast.success(`${res.revoked} convite(s) revogado(s)`);
                      } catch (e) {
                        toast.error(e instanceof Error ? e.message : "Erro ao revogar");
                      }
                    }}
                  >
                    <Trash2 className="h-4 w-4 mr-2" />
                    Revogar pendentes sem permissão
                  </Button>
                )}
              </CardHeader>
              <CardContent className="p-0">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>E-mail</TableHead>
                      <TableHead>Papel</TableHead>
                      <TableHead>Permissões</TableHead>
                      <TableHead>Enviado em</TableHead>
                      <TableHead>Expira em</TableHead>
                      <TableHead className="w-[100px]" />
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {invites.map((i) => {
                      const hasSet = !!i.permission_set_id;
                      return (
                        <TableRow key={i.id}>
                          <TableCell className="text-sm">{i.email}</TableCell>
                          <TableCell>
                            <Badge variant="outline">{TEAM_ROLE_LABELS[i.role]}</Badge>
                          </TableCell>
                          <TableCell>
                            {hasSet ? (
                              <Badge variant="secondary">
                                {i.permission_set_name ?? "Conjunto"}
                              </Badge>
                            ) : (
                              <Badge variant="destructive">Sem permissão — recrie</Badge>
                            )}
                          </TableCell>
                          <TableCell className="text-sm text-muted-foreground">
                            {formatDateTime(i.created_at)}
                          </TableCell>
                          <TableCell className="text-sm text-muted-foreground">
                            {formatDateTime(i.expires_at)}
                          </TableCell>
                          <TableCell className="text-right">
                            <div className="flex items-center justify-end gap-1">
                              <Button
                                variant="ghost"
                                size="icon"
                                onClick={() => handleResendInvite(i.id)}
                                aria-label="Reenviar convite"
                                title={
                                  hasSet
                                    ? "Reenviar convite"
                                    : "Convite sem permissão — revogue e crie um novo"
                                }
                                disabled={!hasSet}
                              >
                                <Send className="h-4 w-4" />
                              </Button>
                              <Button
                                variant="ghost"
                                size="icon"
                                onClick={() => handleRevokeInvite(i.id)}
                                aria-label="Revogar convite"
                                title="Revogar convite"
                              >
                                <Trash2 className="h-4 w-4" />
                              </Button>
                            </div>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          )}
        </TabsContent>

        {/* Roles & unlinked accounts tab */}
        <TabsContent value="roles" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Matriz de permissões</CardTitle>
              <CardDescription>O que cada papel pode fazer no workspace.</CardDescription>
            </CardHeader>
            <CardContent className="p-0">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Recurso</TableHead>
                    <TableHead className="text-center w-[120px]">Admin</TableHead>
                    <TableHead className="text-center w-[120px]">Gestor</TableHead>
                    <TableHead className="text-center w-[120px]">Membro</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {ROLE_PERMISSIONS.map((p) => (
                    <TableRow key={p.feature}>
                      <TableCell className="text-sm">{p.feature}</TableCell>
                      <TableCell className="text-center">
                        {p.admin ? (
                          <Check className="h-4 w-4 mx-auto text-primary" />
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </TableCell>
                      <TableCell className="text-center">
                        {p.manager ? (
                          <Check className="h-4 w-4 mx-auto text-primary" />
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </TableCell>
                      <TableCell className="text-center">
                        {p.member ? (
                          <Check className="h-4 w-4 mx-auto text-primary" />
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>

          {activeTab === "roles" && (
            <MemberLegacyAccountsBoundary policyRequired={invitePolicy.current?.policyRequired}>
              <UnlinkedAccountsCard
                onLinked={() => {
                  void refetch();
                  void refetchInvites();
                }}
              />
            </MemberLegacyAccountsBoundary>
          )}
        </TabsContent>
      </Tabs>

      {personLinkTarget && draftIdentity === invitePolicy.identity && (
        <MemberPersonLinkDialog
          key={`${invitePolicy.identity}:${personLinkTarget}`}
          open
          memberId={personLinkTarget}
          showPolicy
          onClose={closePersonLink}
          onSaved={refresh}
        />
      )}
      <DeactivateMemberDialog
        member={toDeactivate}
        candidates={activeRows}
        onClose={() => setToDeactivate(null)}
        onDone={refresh}
      />

      {/* Remove confirm with impact + reassign */}
      <AlertDialog open={!!toRemove} onOpenChange={(o) => !o && !removing && setToRemove(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remover usuário do workspace?</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-3 text-sm">
                <p>
                  <strong className="text-foreground">
                    {toRemove?.full_name || toRemove?.email}
                  </strong>{" "}
                  perderá o acesso imediatamente.
                </p>
                {assignedLoading && <p className="text-muted-foreground">Analisando impacto…</p>}
                {!assignedLoading && assignedInfo && assignedInfo.total > 0 && (
                  <div className="rounded-md border border-warning/30 bg-warning/10 p-3 space-y-2">
                    <p className="text-foreground font-medium">
                      Este usuário é proprietário de {assignedInfo.total} registro(s):
                    </p>
                    <ul className="text-xs text-muted-foreground space-y-0.5">
                      {Object.entries(assignedInfo.counts)
                        .filter(([, v]) => v > 0)
                        .map(([k, v]) => (
                          <li key={k}>
                            • {v} {k}
                          </li>
                        ))}
                    </ul>
                  </div>
                )}
                {!assignedLoading && assignedInfo && assignedInfo.total > 0 && (
                  <div className="space-y-1.5">
                    <Label htmlFor="reassign-to">Reatribuir para</Label>
                    <Select value={reassignTo} onValueChange={setReassignTo}>
                      <SelectTrigger id="reassign-to">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="__none__">Deixar sem proprietário</SelectItem>
                        {reassignCandidates.map((c) => (
                          <SelectItem key={c.user_id} value={c.user_id}>
                            {c.full_name || c.email || c.user_id.slice(0, 8)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                )}
                {!assignedLoading && assignedInfo && assignedInfo.total === 0 && (
                  <p className="text-muted-foreground">
                    Este usuário não é proprietário de nenhum registro.
                  </p>
                )}
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={removing}>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleRemove}
              disabled={removing || assignedLoading}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {removing ? "Removendo…" : "Remover"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Edit dialog */}
      <Dialog open={!!editing} onOpenChange={(o) => !o && setEditing(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Editar usuário</DialogTitle>
            <DialogDescription>
              Atualize nome, telefone {editing?.is_owner ? "" : "e papel "}do usuário.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <div className="space-y-1.5">
              <Label htmlFor="edit-name">
                Nome completo <span className="text-destructive">*</span>
              </Label>
              <Input
                id="edit-name"
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
                autoFocus
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="edit-email">E-mail</Label>
              <Input type="email" id="edit-email" value={editing?.email || ""} disabled />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="edit-phone">
                Telefone celular <span className="text-destructive">*</span>
              </Label>
              <PhoneInput id="edit-phone" required value={editPhone} onChange={setEditPhone} />
            </div>
            {!editing?.is_owner && (
              <div className="space-y-1.5">
                <Label htmlFor="edit-role">Papel</Label>
                <Select value={editRole} onValueChange={(v) => setEditRole(v as TeamRole)}>
                  <SelectTrigger id="edit-role">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {(Object.keys(TEAM_ROLE_LABELS) as TeamRole[]).map((k) => {
                      const Icon = ROLE_ICONS[k];
                      return (
                        <SelectItem key={k} value={k}>
                          <div className="flex items-center gap-2">
                            <Icon className="h-4 w-4 text-muted-foreground" />
                            <span>{TEAM_ROLE_LABELS[k]}</span>
                          </div>
                        </SelectItem>
                      );
                    })}
                  </SelectContent>
                </Select>
                <p className="text-xs text-muted-foreground pt-1">{ROLE_DESCRIPTIONS[editRole]}</p>
              </div>
            )}
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setEditing(null)}>
              Cancelar
            </Button>
            <Button onClick={handleSaveEdit} disabled={savingEdit || !canSaveEdit}>
              {savingEdit ? "Salvando…" : "Salvar"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Roles dialog */}
      <Dialog open={!!rolesDialog} onOpenChange={(o) => !o && closeRolesDialog()}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Editar cargos do usuário</DialogTitle>
            <DialogDescription>
              Escolha o cargo principal, cargos extras e pacotes de permissões para{" "}
              <span className="font-medium text-foreground">
                {rolesDialog?.full_name || rolesDialog?.email}
              </span>
              .
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-2 max-h-[60vh] overflow-y-auto pr-1">
            <div className="space-y-2">
              <Label>Cargo principal</Label>
              <Select
                value={primaryRoleId ?? "__none__"}
                onValueChange={(v) => setPrimaryRoleId(v === "__none__" ? null : v)}
              >
                <SelectTrigger>
                  <SelectValue placeholder="Selecione um cargo" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__none__">Nenhum cargo principal</SelectItem>
                  {jobRoles.map((j) => (
                    <SelectItem key={j.id} value={j.id}>
                      <div className="flex items-center gap-2">
                        <span
                          className="h-2.5 w-2.5 rounded-full"
                          style={{ backgroundColor: j.color ?? "currentColor" }}
                        />
                        <span>{j.name}</span>
                      </div>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">
                Define o papel padrão do usuário nos módulos (ex: Vendedor, Recrutador).
              </p>
            </div>

            <div className="space-y-2">
              <Label>Cargos extras</Label>
              <div className="rounded-md border divide-y">
                {jobRoles.map((j) => {
                  const checked = extraRoleIds.includes(j.id);
                  const isPrimary = primaryRoleId === j.id;
                  return (
                    <label
                      key={j.id}
                      className="flex items-center justify-between gap-3 p-3 cursor-pointer hover:bg-muted/50"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className="h-2.5 w-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: j.color ?? "currentColor" }}
                        />
                        <div className="min-w-0">
                          <p className="text-sm font-medium truncate">{j.name}</p>
                          {j.description && (
                            <p className="text-xs text-muted-foreground truncate">
                              {j.description}
                            </p>
                          )}
                        </div>
                      </div>
                      <Checkbox
                        checked={checked || isPrimary}
                        disabled={isPrimary}
                        onCheckedChange={(c) => {
                          setExtraRoleIds((prev) =>
                            c ? [...prev, j.id] : prev.filter((id) => id !== j.id),
                          );
                        }}
                        aria-label={`Selecionar ${j.name}`}
                      />
                    </label>
                  );
                })}
                {jobRoles.length === 0 && (
                  <p className="p-3 text-sm text-muted-foreground">Nenhum cargo disponível.</p>
                )}
              </div>
            </div>

            <div className="space-y-2">
              <Label>Pacotes de permissões extras</Label>
              <div className="rounded-md border divide-y">
                {permissionSets
                  .filter((s) => s.module !== "__bundle__")
                  .map((s) => (
                    <label
                      key={s.id}
                      className="flex items-center justify-between gap-3 p-3 cursor-pointer hover:bg-muted/50"
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-medium truncate">{s.name}</p>
                        {s.description && (
                          <p className="text-xs text-muted-foreground truncate">{s.description}</p>
                        )}
                        {s.permission_keys.length > 0 && (
                          <p className="text-xs text-muted-foreground mt-0.5">
                            {s.permission_keys.length} permissão(ões)
                          </p>
                        )}
                      </div>
                      <Checkbox
                        checked={extraSetIds.includes(s.id)}
                        onCheckedChange={(c) => {
                          setExtraSetIds((prev) =>
                            c ? [...prev, s.id] : prev.filter((id) => id !== s.id),
                          );
                        }}
                        aria-label={`Selecionar ${s.name}`}
                      />
                    </label>
                  ))}
                {permissionSets.filter((s) => s.module !== "__bundle__").length === 0 && (
                  <p className="p-3 text-sm text-muted-foreground">Nenhum pacote disponível.</p>
                )}
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={closeRolesDialog} disabled={savingRoles}>
              Cancelar
            </Button>
            <Button onClick={handleSaveRoles} disabled={savingRoles}>
              {savingRoles ? "Salvando…" : "Salvar cargos"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
