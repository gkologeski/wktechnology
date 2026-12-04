import { describe, expect, it } from "vitest";
import type { MemberPersonLink } from "@/lib/people/member-links.functions";
import {
  filterTeamMembers,
  hasActiveTeamMemberFilters,
  parseTeamMembersSearch,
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

const LINKS = new Map<string, MemberPersonLink>([
  [
    "u-owner",
    {
      memberId: "u-owner",
      memberName: "Ana Paula",
      memberStatus: "active",
      identityKind: "collaborator",
      exceptionReason: null,
      revision: 1,
      person: { id: "p-1", label: "Ana Paula Silva", status: "active", archived: false },
      linkStatus: "linked",
    },
  ],
  [
    "u-inactive",
    {
      memberId: "u-inactive",
      memberName: "Bruno Costa",
      memberStatus: "inactive",
      identityKind: "technical",
      exceptionReason: "Conta de integração",
      revision: 1,
      person: null,
      linkStatus: "pending",
    },
  ],
  [
    "u-pending",
    {
      memberId: "u-pending",
      memberName: "Carla Dias",
      memberStatus: "active",
      identityKind: "collaborator",
      exceptionReason: null,
      revision: 1,
      person: null,
      linkStatus: "pending",
    },
  ],
  [
    "u-external",
    {
      memberId: "u-external",
      memberName: "Daniel Externo",
      memberStatus: "active",
      identityKind: "external",
      exceptionReason: "Consultor externo",
      revision: 1,
      person: null,
      linkStatus: "pending",
    },
  ],
  [
    "u-review",
    {
      memberId: "u-review",
      memberName: "Eva Conferir",
      memberStatus: "active",
      identityKind: "collaborator",
      exceptionReason: null,
      revision: 1,
      person: null,
      linkStatus: "ambiguous",
    },
  ],
]);

const BASE: TeamMemberFilterState = {
  query: "",
  role: "all",
  status: "all",
  link: "all",
  kind: "all",
  set: "all",
};

const run = (patch: Partial<TeamMemberFilterState>, linksAvailable = true) =>
  filterTeamMembers(MEMBERS, { ...BASE, ...patch }, { linksAvailable, linksByMemberId: LINKS }).map(
    (m) => m.user_id,
  );

describe("member-filters", () => {
  it("filtra por busca em nome ou e-mail", () => {
    expect(run({ query: "parceiro.com" })).toEqual(["u-external"]);
    expect(run({ query: "  bruno " })).toEqual(["u-inactive"]);
  });

  it("filtra por papel no workspace", () => {
    expect(run({ role: "admin" })).toEqual(["u-owner"]);
    expect(run({ role: "manager" })).toEqual(["u-inactive", "u-review"]);
    expect(run({ role: "member" })).toEqual(["u-pending", "u-external"]);
  });

  it("filtra por status de acesso (ativo, inativo e convite pendente)", () => {
    expect(run({ status: "active" })).toEqual(["u-owner", "u-external", "u-review"]);
    expect(run({ status: "inactive" })).toEqual(["u-inactive"]);
    expect(run({ status: "pending" })).toEqual(["u-pending"]);
  });

  it("filtra por vínculo com pessoa no TechPeople", () => {
    expect(run({ link: "linked" })).toEqual(["u-owner"]);
    expect(run({ link: "unlinked" })).toEqual(["u-inactive", "u-pending", "u-external"]);
    expect(run({ link: "review" })).toEqual(["u-review"]);
  });

  it("filtra por tipo de identidade sem expor registros restritos", () => {
    expect(run({ kind: "collaborator" })).toEqual(["u-owner", "u-pending"]);
    expect(run({ kind: "technical" })).toEqual(["u-inactive"]);
    expect(run({ kind: "external" })).toEqual(["u-external"]);
  });

  it("filtra por perfil de permissões (específico e sem perfil)", () => {
    expect(run({ set: SET_SALES })).toEqual(["u-owner", "u-external"]);
    expect(run({ set: SET_READONLY })).toEqual(["u-inactive", "u-external"]);
    expect(run({ set: "__none__" })).toEqual(["u-pending", "u-review"]);
  });

  it("combina múltiplos filtros simultaneamente", () => {
    expect(
      run({
        role: "member",
        status: "active",
        link: "unlinked",
        kind: "external",
        set: SET_SALES,
      }),
    ).toEqual(["u-external"]);
  });

  it("ignora filtros de vínculo e tipo quando vínculos não puderem ser consultados", () => {
    expect(run({ link: "linked", kind: "external" }, false)).toEqual([
      "u-owner",
      "u-inactive",
      "u-pending",
      "u-external",
      "u-review",
    ]);
    expect(hasActiveTeamMemberFilters({ ...BASE, link: "linked", kind: "external" }, false)).toBe(
      false,
    );
    expect(hasActiveTeamMemberFilters({ ...BASE, link: "linked" }, true)).toBe(true);
  });

  it("valida e sanitiza parâmetros da URL preservando memberLinkUserId", () => {
    const parsed = parseTeamMembersSearch({
      memberLinkUserId: MEMBER_UUID,
      q: "ana",
      role: "admin",
      status: "pending",
      link: "review",
      kind: "technical",
      set: SET_SALES,
    });
    expect(parsed).toEqual({
      memberLinkUserId: MEMBER_UUID,
      q: "ana",
      role: "admin",
      status: "pending",
      link: "review",
      kind: "technical",
      set: SET_SALES,
    });
    expect(toTeamMemberFilterState(parsed)).toEqual({
      query: "ana",
      role: "admin",
      status: "pending",
      link: "review",
      kind: "technical",
      set: SET_SALES,
    });

    expect(
      parseTeamMembersSearch({
        memberLinkUserId: "not-a-uuid",
        role: "superadmin",
        status: "archived",
        link: "broken",
        kind: "robot",
        set: "invalid",
      }),
    ).toEqual({});
    expect(parseTeamMembersSearch({ set: "__none__" })).toEqual({ set: "__none__" });
  });
});
