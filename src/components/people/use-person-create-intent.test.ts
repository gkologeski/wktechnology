// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it } from "vitest";
import { usePersonCreateIntent } from "./use-person-create-intent";

type Input = Parameters<typeof usePersonCreateIntent>[0];
let root: Root, host: HTMLDivElement;
let input: Input;
function Harness(props: Input) {
  const dialog = usePersonCreateIntent(props);
  return createElement(
    "div",
    null,
    createElement("button", { onClick: () => dialog.setOpen(true) }, "Cadastrar pessoa"),
    dialog.open
      ? createElement(
          "section",
          { role: "dialog" },
          "Cadastro canônico",
          createElement("button", { onClick: () => dialog.setOpen(false) }, "Fechar"),
        )
      : null,
  );
}
async function render(patch: Partial<Input> = {}) {
  input = { ...input, ...patch };
  await act(async () => root.render(createElement(Harness, input)));
}
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  input = {
    requested: true,
    principal: "actor-a/workspace-a",
    identity: "a:loading",
    pending: true,
    canCreate: false,
  };
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});
it("waits for async permissions and opens the canonical form once in the original session", async () => {
  await render();
  expect(host.querySelector('[role="dialog"]')).toBeNull();
  await render({ pending: false, canCreate: true, identity: "a:authorized" });
  expect(host.querySelector('[role="dialog"]')?.textContent).toContain("Cadastro canônico");
  await act(async () =>
    host
      .querySelector('[role="dialog"] button')!
      .dispatchEvent(new MouseEvent("click", { bubbles: true })),
  );
  await render();
  expect(host.querySelector('[role="dialog"]')).toBeNull();
});
it("waits for the initial authentication result without treating it as an identity switch", async () => {
  await render({ principal: null, identity: "authentication-loading" });
  expect(host.querySelector('[role="dialog"]')).toBeNull();
  await render({
    principal: "actor-a/workspace-a",
    identity: "a:authorized",
    pending: false,
    canCreate: true,
  });
  expect(host.querySelector('[role="dialog"]')).not.toBeNull();
});
it.each([
  { principal: "actor-b/workspace-a", identity: "b:authorized" },
  { principal: "actor-a/workspace-b", identity: "a:workspace-b" },
  { principal: null, identity: "logged-out" },
])("does not transfer a pending URL intent to another identity: %j", async (next) => {
  await render();
  await render({ ...next, pending: false, canCreate: true });
  expect(host.querySelector('[role="dialog"]')).toBeNull();
  await render({ principal: "actor-a/workspace-a", identity: "a:authorized" });
  expect(host.querySelector('[role="dialog"]')).toBeNull();
});
it("invalidates an open draft during permission loss and does not reopen it automatically", async () => {
  await render({ pending: false, canCreate: true, identity: "a:authorized" });
  expect(host.querySelector('[role="dialog"]')).not.toBeNull();
  await render({ pending: true, canCreate: false });
  expect(host.querySelector('[role="dialog"]')).toBeNull();
  await render({ pending: false, canCreate: true });
  expect(host.querySelector('[role="dialog"]')).toBeNull();
  await act(async () =>
    host.querySelector("button")!.dispatchEvent(new MouseEvent("click", { bubbles: true })),
  );
  expect(host.querySelector('[role="dialog"]')).not.toBeNull();
});
it("denied direct URLs never open a form, even after a later permission grant", async () => {
  await render({ pending: false, identity: "a:denied" });
  expect(host.querySelector('[role="dialog"]')).toBeNull();
  await render({ canCreate: true, identity: "a:authorized" });
  expect(host.querySelector('[role="dialog"]')).toBeNull();
});
