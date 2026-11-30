# Enriquecimento com lotes menores

1. **Implementado:** tamanho padrão de 20 registros por chamada; 100 contatos geram cinco lotes sequenciais.
2. **Escopo:** apenas divisão no cliente e documentação; processamento, cancelamento, autorização e preservação dos resultados anteriores permanecem existentes.
3. **Criado:** este relatório.
4. **Alterados:** `src/lib/integrations/enrichment-batching.ts`, seu teste, `docs/help/crm/enriquecer-cadastros.md`, `src/lib/help/official-catalogue.json` e `docs/security/permission-contracts.json`.
5. **Removidos:** nenhum arquivo.
6. **Revisão:** constante anterior era 500; janela já calculava lotes/progresso a partir dela. O gate geral encontrou contrato preexistente desatualizado para os tipos gerados da integração com o banco, fora deste ajuste.
7. **Correções:** limite reduzido, teste antigo ajustado, teste explícito de 100 contatos sem perdas/duplicações e Ajuda v13 preparada. Contrato do utilitário puro classificado sem novos acessos.
8. **Validações:** `bunx vitest run src/lib/integrations/enrichment-batching.test.ts src/lib/integrations/enrichment-job-items.test.ts src/lib/integrations/enrichment-company-context.test.ts src/lib/help/help-catalogue.test.ts --maxWorkers=2`: 27 testes aprovados; ESLint dos dois arquivos de lotes: sem erros; `bun run help:coverage`: 258/258 telas; `git diff --check`: sem erros. `bun run permissions:check`: permanece reprovado exclusivamente pelo contrato preexistente de tipos gerados, não por arquivos deste ajuste. Build/typecheck manuais não executados: validação automática do ambiente; último registro observado em `build-errors.log` indicava `build OK`.
9. **Testes:** divisão de 100 em cinco lotes de 20; divisão de 5.927 sem truncamento; lista vazia e soma de resultados. Testes existentes de enriquecimento/autorização executados sem alterações.
10. **Banco/migrations/permissões:** nenhum schema, policy, grant ou cadastro de negócio alterado; nenhuma migration.
11. **Segurança/privacidade:** mesmos controles autenticados e por registro; sem chaves novas, retry automático ou consulta real ao provedor nesta validação.
12. **UX/acessibilidade:** janela existente preservada, inclusive progresso com `aria-live`. Playwright autenticado selecionou 100 contatos em `/contacts`, abriu a janela e confirmou “5 lotes de até 20 registros”; cancelou sem enviar enriquecimento.
13. **Riscos:** 20 registros reduzem a duração por requisição, mas não eliminam falhas de rede nem garantem duração máxima; falha no lote atual pode deixar gravações parciais existentes, portanto conferir histórico antes de repetir.
14. **Pendências:** publicação não executada; aplicação editorial da Ajuda v13 no banco não executada, feita pelo fluxo autorizado “Atualizar Ajuda oficial”; contrato geral preexistente requer revisão própria. Não se testou um processamento pago completo.
15. **Validação manual:** selecionar 100 contatos, conferir cinco lotes, confirmar execução desejada e acompanhar avanço; verificar histórico antes de repetir eventual falha.
16. **Próximo passo:** revisar a pendência geral, publicar o código e aplicar a Ajuda pelo fluxo autorizado; nenhuma dessas ações foi executada automaticamente.