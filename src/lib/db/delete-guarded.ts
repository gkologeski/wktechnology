// Exclusão por id com verificação de linhas afetadas (lado servidor).
//
// Motivo: quando a política de acesso (RLS) nega uma exclusão, o PostgREST NÃO
// retorna erro — a operação apenas afeta 0 linhas. Sem esta verificação a
// server function responde "ok" e a tela exibe "Excluído" sem nada ter sido
// excluído. O equivalente para o cliente é `src/lib/delete-guard.ts`.

export const DELETE_DENIED_MESSAGE = "Você não tem permissão para excluir este registro.";

const DELETE_FK_CONFLICT_MESSAGE =
  "Não é possível excluir este registro porque existem outros dados vinculados a ele.";
const DELETE_GENERIC_ERROR_MESSAGE = "Não foi possível excluir o registro.";

function toDeleteError(error: unknown): Error {
  if (error instanceof Error) return error;
  if (error && typeof error === "object") {
    const { code, message } = error as { code?: unknown; message?: unknown };
    if (code === "42501") return new Error(DELETE_DENIED_MESSAGE);
    if (code === "23503") return new Error(DELETE_FK_CONFLICT_MESSAGE);
    if (typeof message === "string" && message.trim().length > 0) {
      return new Error(message);
    }
  }
  return new Error(DELETE_GENERIC_ERROR_MESSAGE);
}

function assertGuardedDeleteResult(data: unknown, error: unknown, deniedMessage: string): void {
  if (error) throw toDeleteError(error);
  if (!Array.isArray(data) || data.length === 0) throw new Error(deniedMessage);
}

/**
 * Exclui um registro por id usando o client informado (normalmente
 * `context.supabase`, que respeita RLS como o usuário logado) e lança erro
 * quando nenhuma linha foi afetada.
 */
export async function deleteByIdGuarded(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  client: any,
  table: string,
  id: string,
  deniedMessage: string = DELETE_DENIED_MESSAGE,
): Promise<void> {
  const { data, error } = await client.from(table).delete().eq("id", id).select("id");
  assertGuardedDeleteResult(data, error, deniedMessage);
}

/**
 * Igual a `deleteByIdGuarded`, mas para exclusões com filtro composto
 * (ex.: `{ id, workspace_id }` ou `{ workspace_id, user_id }`).
 * Em tabelas sem coluna `id`, informe `returningColumn` com uma coluna da chave.
 * Lança erro quando nenhuma linha foi afetada.
 */
export async function deleteWhereGuarded(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  client: any,
  table: string,
  match: Record<string, unknown>,
  deniedMessage: string = DELETE_DENIED_MESSAGE,
  returningColumn = "id",
): Promise<void> {
  const { data, error } = await client.from(table).delete().match(match).select(returningColumn);
  assertGuardedDeleteResult(data, error, deniedMessage);
}
