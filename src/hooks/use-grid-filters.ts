import { useMemo, useState, type Dispatch, type SetStateAction } from "react";
import {
  applyGridFilters,
  type GridFilterField,
  type GridFilterState,
  type GridFilterValue,
} from "@/lib/grid-filters";

export type GridFiltersController<T> = {
  /** Nome usado nas visões salvas (saved_views.entity). */
  entity: string;
  rows: readonly T[];
  fields: GridFilterField<T>[];
  state: GridFilterState;
  setState: (s: GridFilterState) => void;
  setField: (key: string, v: GridFilterValue | undefined) => void;
  clear: () => void;
  filtered: T[];
};

/** Estado do painel lateral de filtros + linhas filtradas no cliente. */
export function useGridFilters<T>(
  entity: string,
  rows: readonly T[],
  fields: GridFilterField<T>[],
  controlled?: {
    state: GridFilterState;
    setState: Dispatch<SetStateAction<GridFilterState>>;
    server?: boolean;
  },
): GridFiltersController<T> {
  const [localState, setLocalState] = useState<GridFilterState>({});
  const state = controlled?.state ?? localState;
  const setState = controlled?.setState ?? setLocalState;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const filtered = useMemo(
    () => (controlled?.server ? [...rows] : applyGridFilters(rows, fields, state)),
    [rows, state, controlled?.server],
  );
  const setField = (key: string, v: GridFilterValue | undefined) =>
    setState((prev) => {
      const next = { ...prev };
      if (v) next[key] = v;
      else delete next[key];
      return next;
    });
  return { entity, rows, fields, state, setState, setField, clear: () => setState({}), filtered };
}
