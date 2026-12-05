import type { TeamRole } from "@/lib/teams.functions";

export type MemberStatusFilter = "active" | "inactive" | "all";
export type MemberRoleFilter = "all" | TeamRole;
export type MemberPermissionSetFilter = "all" | "__none__" | string;

export const TEAM_MEMBERS_PAGE_SIZE = 50;

export interface TeamMembersSearch {
  memberLinkUserId?: string;
  q?: string;
  status?: Exclude<MemberStatusFilter, "active">;
  role?: TeamRole;
  set?: string;
}

export interface TeamMemberFilterState {
  query: string;
  status: MemberStatusFilter;
  role: MemberRoleFilter;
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

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const VALID_ROLES = new Set<string>(["admin", "manager", "member"]);
const VALID_NON_DEFAULT_STATUSES = new Set<string>(["inactive", "all"]);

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

  const rawStatus = search["status"];
  if (typeof rawStatus === "string" && VALID_NON_DEFAULT_STATUSES.has(rawStatus)) {
    out.status = rawStatus as Exclude<MemberStatusFilter, "active">;
  }

  const rawRole = search["role"];
  if (typeof rawRole === "string" && VALID_ROLES.has(rawRole)) {
    out.role = rawRole as TeamRole;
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
    status: search.status ?? "active",
    role: search.role ?? "all",
    set: search.set ?? "all",
  };
}

export function hasActiveTeamMemberFilters(filters: TeamMemberFilterState): boolean {
  if (filters.query.trim().length > 0) return true;
  if (filters.status !== "active") return true;
  if (filters.role !== "all") return true;
  if (filters.set !== "all") return true;
  return false;
}

function matchesPermissionSet(
  member: FilterableTeamMember,
  setFilter: MemberPermissionSetFilter,
): boolean {
  if (setFilter === "all") return true;
  if (setFilter === "__none__") return member.extra_set_ids.length === 0;
  return member.extra_set_ids.includes(setFilter);
}

export function filterTeamMembers<T extends FilterableTeamMember>(
  members: ReadonlyArray<T>,
  filters: TeamMemberFilterState,
): T[] {
  const q = filters.query.trim().toLowerCase();
  return members.filter((member) => {
    if (filters.status === "active" && member.status !== "active") return false;
    if (filters.status === "inactive" && member.status !== "inactive") return false;
    if (filters.role !== "all" && member.role !== filters.role) return false;
    if (!matchesPermissionSet(member, filters.set)) return false;

    if (!q) return true;
    return (
      (member.full_name || "").toLowerCase().includes(q) ||
      (member.email || "").toLowerCase().includes(q)
    );
  });
}

export function paginateTeamMembers<T>(
  items: ReadonlyArray<T>,
  page: number,
  pageSize = TEAM_MEMBERS_PAGE_SIZE,
): {
  items: T[];
  page: number;
  totalPages: number;
  total: number;
  start: number;
  end: number;
} {
  const total = items.length;
  const safeSize = Math.max(1, pageSize);
  const totalPages = Math.max(1, Math.ceil(total / safeSize));
  const safePage = Math.min(Math.max(1, Math.floor(page)), totalPages);
  if (total === 0) {
    return { items: [], page: 1, totalPages: 1, total: 0, start: 0, end: 0 };
  }
  const offset = (safePage - 1) * safeSize;
  const slice = items.slice(offset, offset + safeSize);
  return {
    items: slice,
    page: safePage,
    totalPages,
    total,
    start: offset + 1,
    end: offset + slice.length,
  };
}
