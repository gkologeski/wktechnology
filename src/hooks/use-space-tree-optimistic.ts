import { useQueryClient } from "@tanstack/react-query";
import {
  applySpaceTreeChange,
  type SpaceTreeChange,
  type SpaceTreeData,
} from "@/lib/projects/space-tree-cache";

const KEY = ["project-space-tree"] as const;

/** Aplica a mudança em todos os caches da árvore na hora; devolve a função de desfazer. */
export function useSpaceTreeOptimistic() {
  const qc = useQueryClient();
  return (change: SpaceTreeChange) => {
    void qc.cancelQueries({ queryKey: KEY });
    const snapshot = qc.getQueriesData<SpaceTreeData>({ queryKey: KEY });
    for (const [key] of snapshot) {
      const showArchived = key[3] === "all";
      qc.setQueryData<SpaceTreeData>(key, (d) => applySpaceTreeChange(d, change, showArchived));
    }
    return () => {
      for (const [key, data] of snapshot) qc.setQueryData(key, data);
    };
  };
}
