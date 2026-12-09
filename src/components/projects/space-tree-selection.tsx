import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";

export type SpaceTreeKind = "space" | "project" | "list";
export type SpaceTreeItem = { kind: SpaceTreeKind; id: string; name: string; archived: boolean };

type Ctx = {
  selected: Map<string, SpaceTreeItem>;
  isSelected: (kind: SpaceTreeKind, id: string) => boolean;
  toggle: (item: SpaceTreeItem) => void;
  clear: () => void;
};

const SelectionContext = createContext<Ctx | null>(null);
const keyOf = (kind: SpaceTreeKind, id: string) => `${kind}:${id}`;

/** Seleção múltipla de espaços, projetos e listas da árvore (apenas estado de tela). */
export function SpaceTreeSelectionProvider({ children }: { children: ReactNode }) {
  const [selected, setSelected] = useState<Map<string, SpaceTreeItem>>(new Map());
  const toggle = useCallback((item: SpaceTreeItem) => {
    setSelected((prev) => {
      const next = new Map(prev);
      const k = keyOf(item.kind, item.id);
      if (next.has(k)) next.delete(k);
      else next.set(k, item);
      return next;
    });
  }, []);
  const clear = useCallback(() => setSelected(new Map()), []);
  const value = useMemo<Ctx>(
    () => ({
      selected,
      isSelected: (kind, id) => selected.has(keyOf(kind, id)),
      toggle,
      clear,
    }),
    [selected, toggle, clear],
  );
  return <SelectionContext.Provider value={value}>{children}</SelectionContext.Provider>;
}

export function useSpaceTreeSelection(): Ctx {
  const ctx = useContext(SelectionContext);
  if (!ctx) throw new Error("useSpaceTreeSelection fora do provedor");
  return ctx;
}
