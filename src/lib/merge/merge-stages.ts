/** Resultado de uma etapa de movimentação (servidor). */
export type StageResult = { moved: number; timeout: boolean; error: string | null };

export const STAGE_START = 200;
export const STAGE_MIN = 25;
export const STAGE_MAX = 1000;
const MAX_CALLS = 2000;

/**
 * Move os vínculos em etapas até não restar nada. Etapa cancelada por tempo (nada gravado)
 * repete com metade do tamanho; etapas que passam rápido dobram até o máximo.
 * Retorna o total movido; lança erro em PT-BR quando não é possível continuar.
 */
export async function moveInStages(
  run: (limit: number) => Promise<StageResult>,
  onProgress?: (moved: number) => void,
  now: () => number = () => Date.now(),
): Promise<number> {
  let limit = STAGE_START;
  let total = 0;
  for (let i = 0; i < MAX_CALLS; i++) {
    const t0 = now();
    const r = await run(limit);
    if (r.error) throw new Error(r.error);
    if (r.timeout) {
      if (limit <= STAGE_MIN)
        throw new Error(
          "A mesclagem foi cancelada porque o banco demorou demais mesmo em etapas pequenas. Nada ficou pela metade; tente de novo em instantes.",
        );
      limit = Math.max(STAGE_MIN, Math.floor(limit / 2));
      continue;
    }
    if (r.moved === 0) return total;
    total += r.moved;
    onProgress?.(total);
    const ms = now() - t0;
    if (ms < 2000) limit = Math.min(STAGE_MAX, limit * 2);
    else if (ms > 5000) limit = Math.max(STAGE_MIN, Math.floor(limit / 2));
  }
  throw new Error("A mesclagem tem vínculos demais para concluir agora. Nada ficou pela metade.");
}
