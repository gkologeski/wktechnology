import type { MemberIdentityKind, MemberPersonLink } from "@/lib/people/member-links.functions";
import type { TeamRole } from "@/lib/teams.functions";

export type MemberStatusFilter = "all" | "active" | "inactive" | "pending";
export type MemberLinkFilter = "all" | "linked" | "unlinked" | "review";
export type MemberKindFilter = "all" | MemberIdentityKind;
export type MemberRoleFilter = "all" | TeamRole;
export type MemberPermissionSetFilter = "all" | "__none__" | string;

export interface TeamMembersSearch {
  memberLinkUserId?: string;
  q?: string;
  role?: TeamRole;
  status?: Exclude<MemberStatusFilter, "all">;
  link?: Exclude<MemberLinkFilter, "all">;
  kind?: MemberIdentityKind;
  set?: string;
}

export interface TeamMemberFilterState {
  query: string;
  role: MemberRoleFilter;
  status: MemberStatusFilter;
  link: MemberLinkFilter;
  kind: MemberKindFilter;
  set: MemberPermissionSetFilter;
}

export interface FilterableTeamMember {
  user_id: string;
  full_name: string;
  email: string;
  role: TeamRole;
  is_owner: boolean;
  pending: boolean;
  status: "active" | "inactive";
  extra_set_ids: string[];
}

export const MEMBER_STATUS_FILTER_OPTIONS: ReadonlyArray<{
  value: MemberStatusFilter;
  label: string;
}> = [
  { value: "all", label: "Todos os status" },
  { value: "active", label: "Ativo" },
  { value: "inactive", label: "Inativo" },
  { value: "pending", label: "Convite pendente" },
];

export const MEMBER_LINK_FILTER_OPTIONS: ReadonlyArray<{
  value: MemberLinkFilter;
  label: string;
}> = [
  { value: "all", label: "Todos os vínculos" },
  { value: "linked", label: "Com pessoa" },
  { value: "unlinked", label: "Sem pessoa (pendente)" },
  { value: "review", label: "Requer conferência" },
];

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const VALID_ROLES = new Set<string>(["admin", "manager", "member"]);
const VALID_STATUSES = new Set<string>(["active", "inactive", "pending"]);
const VALID_LINKS = new Set<string>(["linked", "unlinked", "review"]);
const VALID_KINDS = new Set<string>(["collaborator", "technical", "external"]);

export function parseTeamMembersSearch(search: Record<string, unknown>): TeamMembersSearch {
  const out: TeamMembersSearch = {};

  const rawMemberLink = search["memberLinkUserId"];
  if (typeof rawMemberLink === "string" && UUID_RE.test(rawMemberLink)) {
    out.memberLinkUserId = rawMemberLink;
  }

  const rawQ = search["q"];
  if (typeof rawQ === "string" && rawQ.length > 0) {
    out.q = rawQ.slice(0, 120);
  }

  const rawRole = search["role"];
  if (typeof rawRole === "string" && VALID_ROLES.has(rawRole)) {
    out.role = rawRole as TeamRole;
  }

  const rawStatus = search["status"];
  if (typeof rawStatus === "string" && VALID_STATUSES.has(rawStatus)) {
    out.status = rawStatus as Exclude<MemberStatusFilter, "all">;
  }

  const rawLink = search["link"];
  if (typeof rawLink === "string" && VALID_LINKS.has(rawLink)) {
    out.link = rawLink as Exclude<MemberLinkFilter, "all">;
  }

  const rawKind = search["kind"];
  if (typeof rawKind === "string" && VALID_KINDS.has(rawKind)) {
    out.kind = rawKind as MemberIdentityKind;
  }

  const rawSet = search["set"];
  if (typeof rawSet === "string" && (rawSet === "__none__" || UUID_RE.test(rawSet))) {
    out.set = rawSet;
  }

  return out;
}

export function toTeamMemberFilterState(search: TeamMembersSearch): TeamMemberFilterState {
  return {
    query: search.q ?? "",
    role: search.role ?? "all",
    status: search.status ?? "all",
    link: search.link ?? "all",
    kind: search.kind ?? "all",
    set: search.set ?? "all",
  };
}

export function hasActiveTeamMemberFilters(
  filters: TeamMemberFilterState,
  linksAvailable: boolean,
): boolean {
  if (filters.query.trim().length > 0) return true;
  if (filters.role !== "all") return true;
  if (filters.status !== "all") return true;
  if (filters.set !== "all") return true;
  if (linksAvailable && (filters.link !== "all" || filters.kind !== "all")) return true;
  return false;
}

function matchesAccessStatus(member: FilterableTeamMember, status: MemberStatusFilter): boolean {
  if (status === "all") return true;
  if (status === "inactive") return member.status === "inactive";
  const isPendingInvite = member.status === "active" && member.pending && !member.is_owner;
  if (status === "pending") return isPendingInvite;
  return member.status === "active" && !isPendingInvite;
}

function matchesPermissionSet(
  member: FilterableTeamMember,
  setFilter: MemberPermissionSetFilter,
): boolean {
  if (setFilter === "all") return true;
  if (setFilter === "__none__") return member.extra_set_ids.length === 0;
  return member.extra_set_ids.includes(setFilter);
}

function matchesLink(
  identity: MemberPersonLink | undefined,
  linkFilter: MemberLinkFilter,
): boolean {
  if (linkFilter === "all") return true;
  const restricted = identity?.linkStatus === "unavailable" || identity?.linkStatus === "ambiguous";
  if (linkFilter === "review") return restricted;
  if (restricted) return false;
  if (linkFilter === "linked") return Boolean(identity?.person);
  return !identity?.person;
}

function matchesIdentityKind(
  identity: MemberPersonLink | undefined,
  kindFilter: MemberKindFilter,
): boolean {
  if (kindFilter === "all") return true;
  if (!identity) return false;
  if (identity.linkStatus === "unavailable" || identity.linkStatus === "ambiguous") {
    return false;
  }
  return identity.identityKind === kindFilter;
}

export function filterTeamMembers<T extends FilterableTeamMember>(
  members: ReadonlyArray<T>,
  filters: TeamMemberFilterState,
  options: {
    linksAvailable: boolean;
    linksByMemberId: ReadonlyMap<string, MemberPersonLink>;
  },
): T[] {
  const q = filters.query.trim().toLowerCase();
  return members.filter((member) => {
    if (filters.role !== "all" && member.role !== filters.role) return false;
    if (!matchesAccessStatus(member, filters.status)) return false;
    if (!matchesPermissionSet(member, filters.set)) return false;

    if (options.linksAvailable) {
      const identity = options.linksByMemberId.get(member.user_id);
      if (!matchesLink(identity, filters.link)) return false;
      if (!matchesIdentityKind(identity, filters.kind)) return false;
    }

    if (!q) return true;
    return (
      (member.full_name || "").toLowerCase().includes(q) ||
      (member.email || "").toLowerCase().includes(q)
    );
  });
}
