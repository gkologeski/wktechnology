-- Reversão da 0580 (cerca de gravações nas 619 tabelas próprias) — NÃO é migração e
-- não roda sozinha. Uso: administração direta do banco, com a cerca desligada
-- (until_at nulo ou vencido). Nunca executar como parte da instalação.
-- Efeito: remove somente os gatilhos p2_final_guard ligados a
-- migration_private.p2_guard(), a função de guarda e a tabela da cerca. Nenhuma
-- outra função, permissão, política, dado ou esquema é tocado. A tabela da cerca
-- guarda apenas a versão e o prazo; não contém evidências a preservar.
-- A remoção trava cada tabela por instantes; com lock_timeout de 1 s, gravação
-- concorrente aborta tudo sem resíduo e a reversão pode ser repetida.

BEGIN;
SET LOCAL lock_timeout='1s';
DO $$
DECLARE r record;
BEGIN
 FOR r IN SELECT tgrelid::regclass rel FROM pg_catalog.pg_trigger WHERE tgname='p2_final_guard' AND tgfoid='migration_private.p2_guard()'::regprocedure ORDER BY tgrelid LOOP
 EXECUTE format('DROP TRIGGER p2_final_guard ON %s',r.rel);
 END LOOP;
END $$;
DROP FUNCTION migration_private.p2_guard();
DROP TABLE migration_private.p2_fence;
COMMIT;
