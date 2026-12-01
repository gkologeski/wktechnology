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
  useQuery: ({ queryKey }: { queryKey: unknown[] }) => mocks.results[String(queryKey[2])],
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
    members: Array.from({ length: 50 }, (_, n) => ({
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
function accountTrigger() {
  return host.querySelector<HTMLButtonElement>("#member-person-account");
}
function saveButton() {
  return [...host.querySelectorAll("button")].find((button) =>
    button.textContent?.includes("Salvar vínculo"),
  );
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
  mocks.results = Object.fromEntries(
    ["context", "editor", "person-options"].map((scope) => [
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
});

it("the real Radix selector shows the authorized linked account outside the first 50 options without saving the draft", async () => {
  expect(data("context").members).toHaveLength(50);
  expect(data("context").members.some((row) => row.id === linkedMember)).toBe(false);
  await render();
  expect(accountTrigger()?.textContent).toBe(`${accountName} · Inativo`);
  expect(saveButton()?.disabled).toBe(true);
  expect(mocks.save).not.toHaveBeenCalled();
  expect(data("context").members).toHaveLength(50);
  expect(data("editor").members).toHaveLength(50);
});

it.each([{ isFetching: true }, { isError: true }, { isFetchedAfterMount: false }])(
  "does not project the cached linked account while its fresh read is unavailable: %j",
  async (state) => {
    Object.assign(mocks.results.editor, state);
    await render();
    expect(host.textContent).not.toContain(accountName);
    expect(accountTrigger()?.textContent).toBe("Selecione a conta existente");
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
    await render();
    expect(host.textContent).not.toContain(accountName);
    expect(accountTrigger()?.textContent).toBe("Selecione a conta existente");
    expect(saveButton()?.disabled).toBe(true);
    expect(mocks.save).not.toHaveBeenCalled();
  },
);

it("removes the selected label when the current authorized read no longer contains the linked member", async () => {
  await render();
  expect(accountTrigger()?.textContent).toContain(accountName);
  data("editor").links = [];
  await render();
  expect(host.textContent).not.toContain(accountName);
  expect(host.textContent).toContain("Conta indisponível neste workspace");
  expect(accountTrigger()?.textContent).toBe("Selecione a conta existente");
  expect(saveButton()?.disabled).toBe(true);
  expect(mocks.save).not.toHaveBeenCalled();
});

it("removes account identity immediately after the view permission is revoked", async () => {
  await render();
  expect(accountTrigger()?.textContent).toContain(accountName);
  mocks.permissions.delete("techpeople.member_links.view.workspace");
  await render();
  expect(host.textContent).not.toContain(accountName);
  expect(accountTrigger()).toBeNull();
  expect(host.textContent).toContain("Vínculo indisponível para seu acesso");
  expect(mocks.save).not.toHaveBeenCalled();
});

it("does not carry a selected account into an unresolved read for another actor or workspace", async () => {
  await render();
  expect(accountTrigger()?.textContent).toContain(accountName);
  mocks.actor = "actor-b";
  mocks.workspace = "workspace-b";
  for (const scope of ["context", "editor"]) mocks.results[scope].isFetchedAfterMount = false;
  await render();
  expect(host.textContent).not.toContain(accountName);
  expect(accountTrigger()).toBeNull();
  expect(mocks.save).not.toHaveBeenCalled();
});

it("changing the selected Radix account waits for its own fresh link without saving or mutating the picker", async () => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe = vi.fn();
      unobserve = vi.fn();
      disconnect = vi.fn();
    },
  );
  const scroll = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollIntoView");
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
    configurable: true,
    value: vi.fn(),
  });
  try {
    const originalMembers = JSON.stringify(data("context").members);
    await render();
    await act(async () =>
      accountTrigger()!.dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }),
      ),
    );
    const option = [...document.querySelectorAll('[role="option"]')].find(
      (row) => row.textContent === "Conta da primeira página 1",
    );
    expect(option).toBeDefined();
    mocks.results.editor.isFetching = true;
    await act(async () =>
      option!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })),
    );
    expect(accountTrigger()?.textContent).toBe("Selecione a conta existente");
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
    expect(accountTrigger()?.textContent).toBe("Conta da primeira página 1");
    expect(host.textContent).not.toContain(accountName);
    expect(saveButton()?.disabled).toBe(true);
    expect(mocks.save).not.toHaveBeenCalled();
    expect(JSON.stringify(data("context").members)).toBe(originalMembers);
  } finally {
    if (scroll) Object.defineProperty(HTMLElement.prototype, "scrollIntoView", scroll);
    else Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
  }
});
