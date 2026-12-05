import { expect, it } from "vitest";
import { isProjectQuickCreateShortcut } from "./quick-create-shortcut";

it("abre o menu do TechProjects com Alt+N", () => {
  expect(
    isProjectQuickCreateShortcut({ key: "n", altKey: true, ctrlKey: false, metaKey: false }),
  ).toBe(true);
  expect(
    isProjectQuickCreateShortcut({ key: "N", altKey: true, ctrlKey: false, metaKey: false }),
  ).toBe(true);
});

it("não captura tecla sem modificador nem atalhos do navegador", () => {
  expect(
    isProjectQuickCreateShortcut({ key: "n", altKey: false, ctrlKey: false, metaKey: false }),
  ).toBe(false);
  expect(
    isProjectQuickCreateShortcut({ key: "n", altKey: true, ctrlKey: true, metaKey: false }),
  ).toBe(false);
  expect(
    isProjectQuickCreateShortcut({ key: "n", altKey: true, ctrlKey: false, metaKey: true }),
  ).toBe(false);
});
