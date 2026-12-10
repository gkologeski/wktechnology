import type { ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import type { MergeEntity } from "@/lib/merge/merge-config";
import { canMergeRecords } from "@/lib/merge/merge.functions";

/** Mostra o conteúdo só para quem pode mesclar o cadastro (o banco confere de novo ao gravar). */
export function MergeAllowed(props: { entity: MergeEntity; children: ReactNode }) {
  const can = useQuery({
    queryKey: ["merge", "can", props.entity],
    queryFn: () => canMergeRecords({ data: { entity: props.entity } }),
    staleTime: 5 * 60_000,
  });
  return can.data?.allowed ? <>{props.children}</> : null;
}
