// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { MemberPersonContext } from "@/lib/people/member-links.functions";
import { MemberPersonLinkDialog } from "./member-person-link-dialog";

const mocks = vi.hoisted(() => ({
  actor: "actor-a",
  workspace: "workspace-a",
  permissions: new Set<string>(),
  results: {} as Record<string, Record<string, unknown>>,
  queries: [] as {
    scope: string;
    input: { memberId?: string; personId?: string; search?: string };
  }[],
  save: vi.fn(),
}));
vi.mock("@/lib/people/people.functions", () => ({ PEOPLE_STATUS_LABELS: { active: "Ativo" } }));
vi.mock("@/lib/auth", () => ({ useAuth: () => ({ user: { id: mocks.actor } }) }));
vi.mock("@/lib/access-control/use-permissions", () => ({
  usePermissions: () => ({
    workspaceId: mocks.workspace,
    isLoading: false,
    isError: false,
    permissions: mocks.permissions,
    can: (key: string) => mocks.permissions.has(key),
    canAny: (keys: string[]) => keys.some((key) => mocks.permissions.has(key)),
  }),
}));
vi.mock("@/lib/view-as-client", () => ({ readViewAs: () => null }));
vi.mock("@tanstack/react-query", () => ({
  useQuery: ({ queryKey }: { queryKey: unknown[] }) => {
    mocks.queries.push({
      scope: String(queryKey[2]),
      input: queryKey[3] as { memberId?: string; personId?: string; search?: string },
    });
    return mocks.results[String(queryKey[2])];
  },
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
}));
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: ReactNode }) => createElement("a", null, children),
}));
vi.mock("@/components/ui/dialog", () => {
  const part = ({ children }: { children?: ReactNode }) => createElement("div", null, children);
  return {
    Dialog: ({ open, children }: { open: boolean; children?: ReactNode }) =>
      open ? createElement("section", { role: "dialog" }, children) : null,
    DialogContent: part,
    DialogHeader: part,
    DialogFooter: part,
    DialogTitle: part,
    DialogDescription: part,
  };
});
vi.mock("@/lib/people/member-links.functions", () => ({
  MEMBER_PERSON_VIEW: "techpeople.member_links.view.workspace",
  MEMBER_PERSON_MANAGE: "techpeople.member_links.manage.workspace",
  getMemberPersonContext: vi.fn(),
  setMemberPersonLink: mocks.save,
  setMemberPersonPolicy: vi.fn(),
}));

let root: Root;
let host: HTMLDivElement;
const personId = "person-current";
const linkedMember = "member-outside-first-page";
const accountName = "Conta atual autorizada fora da primeira página";

function context(): MemberPersonContext {
  return {
    canManage: true,
    policyRequired: true,
    policyRevision: 1,
    links: [
      {
        memberId: linkedMember,
        memberName: accountName,
        memberStatus: "inactive",
        identityKind: "collaborator",
        exceptionReason: null,
        revision: 2,
        person: { id: personId, label: "Pessoa desta ficha", status: "active", archived: false },
        linkStatus: "linked",
      },
    ],
    people: [],
    members: Array.from({ length: 200 }, (_, n) => ({
      id: `member-first-page-${n}`,
      label: `Conta da primeira página ${n}`,
      status: "active",
    })),
    history: [],
  };
}
function data(scope: string): MemberPersonContext {
  return mocks.results[scope].data as MemberPersonContext;
}
async function render() {
  await act(async () =>
    root.render(createElement(MemberPersonLinkDialog, { open: true, personId, onClose: vi.fn() })),
  );
}
function accountInput() {
  return host.querySelector<HTMLInputElement>("#member-person-account");
}
function accountValue() {
  return accountInput()?.value;
}
function saveButton() {
  return [...host.querySelectorAll("button")].find((button) =>
    button.textContent?.includes("Salvar vínculo"),
  );
}
async function typeAccount(value: string) {
  const input = accountInput();
  expect(input).not.toBeNull();
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  await act(async () => {
    setter?.call(input, value);
    input!.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function click(element: Element) {
  await act(async () => {
    element.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  mocks.actor = "actor-a";
  mocks.workspace = "workspace-a";
  mocks.permissions = new Set([
    "techpeople.member_links.view.workspace",
    "techpeople.member_links.manage.workspace",
    "system.members.manage.workspace",
  ]);
  mocks.save.mockReset();
  mocks.queries = [];
  mocks.results = Object.fromEntries(
    ["context", "editor", "person-options", "member-options", "policy"].map((scope) => [
      scope,
      {
        data: context(),
        isFetchedAfterMount: true,
        isFetching: false,
        isError: false,
        refetch: vi.fn(),
      },
    ]),
  );
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("shows the authorized linked account outside the first 200 options without saving the draft", async () => {
  expect(data("context").members).toHaveLength(200);
  expect(data("context").members.some((row) => row.id === linkedMember)).toBe(false);
  await render();
  expect(accountValue()).toBe(`${accountName} · Inativo`);
  expect(saveButton()?.disabled).toBe(true);
  expect(mocks.save).not.toHaveBeenCalled();
  expect(data("context").members).toHaveLength(200);
  expect(data("editor").members).toHaveLength(200);
});

it.each([{ isFetching: true }, { isError: true }, { isFetchedAfterMount: false }])(
  "does not project the cached linked account while its fresh read is unavailable: %j",
  async (state) => {
    Object.assign(mocks.results.editor, state);
    await render();
    expect(host.textContent).not.toContain(accountName);
    expect(accountValue()).toBe("");
    expect(saveButton()?.disabled).toBe(true);
    expect(mocks.save).not.toHaveBeenCalled();
  },
);

it.each(["unavailable", "ambiguous"] as const)(
  "does not disclose a linked member whose current association is %s",
  async (linkStatus) => {
    data("editor").links[0].linkStatus = linkStatus;
    // Even a previously offered choice cannot label an unavailable association.
    data("editor").members.push({ id: linkedMember, label: accountName, status: "inactive" });
    data("member-options").members.push({
      id: linkedMember,
      label: accountName,
      status: "inactive",
    });
    await render();
    expect(host.textContent).not.toContain(accountName);
    expect(accountValue()).toBe("");
    expect(saveButton()?.disabled).toBe(true);
    expect(mocks.save).not.toHaveBeenCalled();
  },
);

it("removes the selected label when the current authorized read no longer contains the linked member", async () => {
  await render();
  expect(accountValue()).toContain(accountName);
  data("editor").links = [];
  await render();
  expect(host.textContent).not.toContain(accountName);
  expect(host.textContent).toContain("Conta indisponível neste workspace");
  expect(accountValue()).toBe("");
  expect(saveButton()?.disabled).toBe(true);
  expect(mocks.save).not.toHaveBeenCalled();
});

it("removes account identity immediately after the view permission is revoked", async () => {
  await render();
  expect(accountValue()).toContain(accountName);
  mocks.permissions.delete("techpeople.member_links.view.workspace");
  await render();
  expect(host.textContent).not.toContain(accountName);
  expect(accountInput()).toBeNull();
  expect(host.textContent).toContain("Vínculo indisponível para seu acesso");
  expect(mocks.save).not.toHaveBeenCalled();
});

it("does not carry a selected account into an unresolved read for another actor or workspace", async () => {
  await render();
  expect(accountValue()).toContain(accountName);
  mocks.actor = "actor-b";
  mocks.workspace = "workspace-b";
  for (const scope of ["context", "editor", "member-options"])
    mocks.results[scope].isFetchedAfterMount = false;
  await render();
  expect(host.textContent).not.toContain(accountName);
  expect(accountInput()).toBeNull();
  expect(mocks.save).not.toHaveBeenCalled();
});

it("searches members on the server and waits for the selected account's fresh link", async () => {
  vi.useFakeTimers();
  const originalMembers = JSON.stringify(data("context").members);
  await render();

  await typeAccount("Conta da primeira página 1");
  expect(accountValue()).toBe("Conta da primeira página 1");
  expect(saveButton()?.disabled).toBe(true);
  expect(host.textContent).not.toContain(accountName);
  expect(host.textContent).toContain("Selecione uma conta da lista");

  await act(async () => {
    vi.advanceTimersByTime(300);
  });
  const memberQueries = mocks.queries.filter((query) => query.scope === "member-options");
  expect(memberQueries.at(-1)?.input).toMatchObject({
    memberId: linkedMember,
    personId,
    search: "Conta da primeira página 1",
  });

  const option = [...host.querySelectorAll('[role="option"]')].find(
    (row) => row.textContent === "Conta da primeira página 1",
  );
  expect(option).toBeDefined();
  mocks.results.editor.isFetching = true;
  await click(option!);
  expect(accountValue()).toBe("");
  expect(host.textContent).not.toContain(accountName);
  expect(saveButton()?.disabled).toBe(true);

  data("editor").links = [
    {
      ...data("editor").links[0],
      memberId: "member-first-page-1",
      memberName: "Conta da primeira página 1",
      memberStatus: "active",
      person: null,
      revision: 0,
      linkStatus: "pending",
    },
  ];
  mocks.results.editor.isFetching = false;
  await render();
  expect(accountValue()).toBe("Conta da primeira página 1");
  expect(host.textContent).not.toContain(accountName);
  expect(saveButton()?.disabled).toBe(true);
  expect(mocks.save).not.toHaveBeenCalled();
  expect(JSON.stringify(data("context").members)).toBe(originalMembers);
});

it("clearing the chosen account requires an explicit new selection before saving", async () => {
  await render();
  const clear = [...host.querySelectorAll("button")].find(
    (button) =>
      button.getAttribute("aria-label")?.toLocaleLowerCase() === "limpar membro do workspace",
  );
  expect(clear).toBeDefined();
  await click(clear!);

  expect(accountValue()).toBe("");
  expect(accountInput()?.getAttribute("aria-expanded")).toBe("true");
  expect(host.textContent).toContain("Selecione uma conta da lista");
  expect(host.textContent).not.toContain(accountName);
  expect(saveButton()?.disabled).toBe(true);
  expect(mocks.save).not.toHaveBeenCalled();
});

it("keeps workspace linking policy collapsed until expanded when showPolicy is enabled", async () => {
  await act(async () =>
    root.render(
      createElement(MemberPersonLinkDialog, {
        open: true,
        memberId: linkedMember,
        showPolicy: true,
        onClose: vi.fn(),
      }),
    ),
  );

  expect(mocks.queries.some((query) => query.scope === "policy")).toBe(false);
  const toggle = [...host.querySelectorAll("button")].find((button) =>
    button.textContent?.includes("Regra de vinculação do workspace"),
  );
  expect(toggle).toBeDefined();
  expect(toggle?.getAttribute("aria-expanded")).toBe("false");

  await click(toggle!);
  expect(toggle?.getAttribute("aria-expanded")).toBe("true");
  expect(mocks.queries.some((query) => query.scope === "policy")).toBe(true);
  expect(host.textContent).toContain("Exigir Pessoa no TechPeople");
});
