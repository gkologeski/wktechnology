# MESCLA-LOTE — Mesclar empresas com muitos vínculos sem estourar o tempo

Porte M, estimativa 2–3 h (preparar, testar no banco com dados descartáveis e no navegador). Sem publicar.

## Causa confirmada
- As duas fichas "WK Technology": uma tem 27 contatos e 11.025 atividades; a outra tem 3 contatos e 1 negócio.
- Hoje a mesclagem move os vínculos um registro por vez (lê, guarda cópia para o Desfazer e atualiza cada linha). Com 11 mil atividades isso passa do limite de 8 s do banco, e tudo é cancelado (logs de 17:42–17:44 UTC: "canceling statement due to statement timeout"). Nada foi movido.
- Várias ligações com empresa não têm índice (negócios, cotações, projetos, conversas de e-mail, entre outras), o que deixa a pré-visualização e a busca de vínculos mais lentas.

## O que muda
1. **Mover em lote:** cada tabela ligada passa a ser atualizada numa única instrução, guardando de uma vez a lista do que mudou para o Desfazer. O Desfazer também passa a restaurar em lote.
2. **Principal sugerido:** ao comparar, a janela pré-seleciona como principal a ficha com mais vínculos e mostra quantos itens serão movidos em cada sentido, para evitar mover 11 mil registros quando bastaria mover 30.
3. **Índices** nas ligações com empresa, contato, lead e negócio que ainda não têm, acelerando pré-visualização e mesclagem.
4. **Mensagem clara** se ainda assim o tempo estourar: "A mesclagem tem vínculos demais para uma vez só…", sem texto técnico em inglês.

Não aumento o limite de tempo do banco, não contorno permissões e não mexo em outros dados. A regra de 22/11 continua valendo para movimentos em lote fora da mesclagem; esta mesclagem foi liberada por você.

## Validação
- Teste no banco com dados descartáveis: mesclar e desfazer com 12 mil atividades dentro do limite, conferindo que tudo volta igual.
- No navegador: mesclar as duas "WK Technology" e conferir contatos, negócio e atividades na principal; Desfazer disponível.
- Testes da lógica de escolha do principal.

## Detalhes técnicos
- Nova migração redefinindo `merge_private.record_merge_apply`/`record_merge_undo`: por ref, `WITH moved AS (UPDATE ... SET col=$primary WHERE col=$secondary RETURNING pk, to_jsonb(...))` agregando em `record_merges` (jsonb por tabela); tabelas sem PK e conflitos de unicidade (pontes como `deal_contacts`) tratados com `DELETE ... WHERE EXISTS` da duplicata antes do UPDATE, registrando a linha removida.
- Mesma migração: `CREATE INDEX IF NOT EXISTS` em deals/quotes/projects/email_threads/sdr_enrollments/finance_sales/contaazul_person_links/proposals etc. (company_id) e equivalentes para contacts/leads/deals.
- `merge.server.ts`: mapear 57014 para mensagem em PT-BR; `merge-record-dialog.tsx`: escolha inicial do principal pelo total de vínculos do preview.
- Contrato de permissões e artigo da Ajuda atualizados; `permissions:check` e testes.
