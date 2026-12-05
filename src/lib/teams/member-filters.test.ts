import { describe, expect, it } from "vitest";
import {
  filterTeamMembers,
  hasActiveTeamMemberFilters,
  paginateTeamMembers,
  parseTeamMembersSearch,
  TEAM_MEMBERS_PAGE_SIZE,
  toTeamMemberFilterState,
  type FilterableTeamMember,
  type TeamMemberFilterState,
} from "./member-filters";

const SET_SALES = "11111111-1111-4111-8111-111111111111";
const SET_READONLY = "22222222-2222-4222-8222-222222222222";
const MEMBER_UUID = "33333333-3333-4333-8333-333333333333";

const MEMBERS: FilterableTeamMember[] = [
  {
    user_id: "u-owner",
    full_name: "Ana Paula",
    email: "ana@empresa.com",
    role: "admin",
    is_owner: true,
    pending: true,
    status: "active",
    extra_set_ids: [SET_SALES],
  },
  {
    user_id: "u-inactive",
    full_name: "Bruno Costa",
    email: "bruno@empresa.com",
    role: "manager",
    is_owner: false,
    pending: false,
    status: "inactive",
    extra_set_ids: [SET_READONLY],
  },
  {
    user_id: "u-pending",
    full_name: "Carla Dias",
    email: "carla@empresa.com",
    role: "member",
    is_owner: false,
    pending: true,
    status: "active",
    extra_set_ids: [],
  },
  {
    user_id: "u-external",
    full_name: "Daniel Externo",
    email: "daniel@parceiro.com",
    role: "member",
    is_owner: false,
    pending: false,
    status: "active",
    extra_set_ids: [SET_SALES, SET_READONLY],
  },
  {
    user_id: "u-review",
    full_name: "Eva Conferir",
    email: "eva@empresa.com",
    role: "manager",
    is_owner: false,
    pending: false,
    status: "active",
    extra_set_ids: [],
  },
];

const BASE: TeamMemberFilterState = {
  query: "",
  status: "active",
  role: "all",
  set: "all",
};

const run = (patch: Partial<TeamMemberFilterState>) =>
  filterTeamMembers(MEMBERS, { ...BASE, ...patch }).map((m) => m.user_id);

describe("member-filters", () => {
  it("exibe apenas membros ativos por padrão e permite filtrar inativos ou todos sob demanda", () => {
    expect(run({})).toEqual(["u-owner", "u-pending", "u-external", "u-review"]);
    expect(run({ query: "bruno" })).toEqual([]);
    expect(run({ status: "inactive" })).toEqual(["u-inactive"]);
    expect(run({ status: "inactive", query: "bruno" })).toEqual(["u-inactive"]);
    expect(run({ status: "all" })).toEqual([
      "u-owner",
      "u-inactive",
      "u-pending",
      "u-external",
      "u-review",
    ]);
  });

  it("filtra por busca em nome ou e-mail", () => {
    expect(run({ query: "parceiro.com" })).toEqual(["u-external"]);
    expect(run({ query: "  eva " })).toEqual(["u-review"]);
  });

  it("filtra por papel no workspace", () => {
    expect(run({ role: "admin" })).toEqual(["u-owner"]);
    expect(run({ role: "manager" })).toEqual(["u-review"]);
    expect(run({ role: "member" })).toEqual(["u-pending", "u-external"]);
  });

  it("filtra por perfil de permissões (específico e sem perfil)", () => {
    expect(run({ set: SET_SALES })).toEqual(["u-owner", "u-external"]);
    expect(run({ set: SET_READONLY })).toEqual(["u-external"]);
    expect(run({ set: "__none__" })).toEqual(["u-pending", "u-review"]);
  });

  it("combina múltiplos filtros simultaneamente", () => {
    expect(
      run({
        role: "member",
        set: SET_SALES,
      }),
    ).toEqual(["u-external"]);
  });

  it("indica quando há filtros ativos", () => {
    expect(hasActiveTeamMemberFilters(BASE)).toBe(false);
    expect(hasActiveTeamMemberFilters({ ...BASE, query: "  " })).toBe(false);
    expect(hasActiveTeamMemberFilters({ ...BASE, query: "ana" })).toBe(true);
    expect(hasActiveTeamMemberFilters({ ...BASE, status: "inactive" })).toBe(true);
    expect(hasActiveTeamMemberFilters({ ...BASE, status: "all" })).toBe(true);
    expect(hasActiveTeamMemberFilters({ ...BASE, role: "manager" })).toBe(true);
    expect(hasActiveTeamMemberFilters({ ...BASE, set: "__none__" })).toBe(true);
  });

  it("valida e sanitiza parâmetros da URL mantendo status válido e ignorando filtros legados de vínculo/tipo", () => {
    const parsed = parseTeamMembersSearch({
      memberLinkUserId: MEMBER_UUID,
      q: "ana",
      role: "admin",
      status: "inactive",
      link: "review",
      kind: "technical",
      set: SET_SALES,
    });
    expect(parsed).toEqual({
      memberLinkUserId: MEMBER_UUID,
      q: "ana",
      status: "inactive",
      role: "admin",
      set: SET_SALES,
    });
    expect(toTeamMemberFilterState(parsed)).toEqual({
      query: "ana",
      status: "inactive",
      role: "admin",
      set: SET_SALES,
    });

    expect(
      parseTeamMembersSearch({
        memberLinkUserId: "not-a-uuid",
        status: "active",
        role: "superadmin",
        set: "invalid",
      }),
    ).toEqual({});
    expect(parseTeamMembersSearch({ status: "all" })).toEqual({ status: "all" });
    expect(parseTeamMembersSearch({ status: "pending" })).toEqual({});
    expect(parseTeamMembersSearch({ set: "__none__" })).toEqual({ set: "__none__" });
  });

  it("pagina resultados em blocos de 50 e limita páginas fora do intervalo", () => {
    expect(TEAM_MEMBERS_PAGE_SIZE).toBe(50);
    const list = Array.from({ length: 120 }, (_, i) => i + 1);

    const p1 = paginateTeamMembers(list, 1);
    expect(p1.page).toBe(1);
    expect(p1.totalPages).toBe(3);
    expect(p1.start).toBe(1);
    expect(p1.end).toBe(50);
    expect(p1.items).toHaveLength(50);

    const p3 = paginateTeamMembers(list, 99);
    expect(p3.page).toBe(3);
    expect(p3.start).toBe(101);
    expect(p3.end).toBe(120);
    expect(p3.items).toHaveLength(20);

    const empty = paginateTeamMembers([], 2);
    expect(empty).toEqual({ items: [], page: 1, totalPages: 1, total: 0, start: 0, end: 0 });
  });
});
