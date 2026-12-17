# CRIA-COMPRA — correção do erro ao contratar fornecedor

Porte M; estimativa inicial 60–90 minutos. Código preparado e testado; não publicado.

1. **Resultado:** criação de compra e preenchimento do modelo consultam apenas `contracts.contracting_legal_entity_id`, que já possui leitura autorizada.
2. **Escopo:** dois caminhos em `purchase-from-sale.server.ts`; o gravador compartilhado, criação delegada, autenticação, políticas e permissões de cargos permanecem como estavam.
3. **Arquivos criados:** `src/lib/contracts/purchase-source-read-postgres.test.ts`, este relatório e migrations gerenciadas 0570/0571 com seus snapshots.
4. **Arquivos alterados:** `purchase-from-sale.server.ts`, `purchase-from-sale.test.ts`, `docs/help/contracts/aninhar-contratos.md` (v12), `src/lib/help/official-catalogue.json`, `docs/security/permission-contracts.json`, `roadmap.md` e journal gerenciado. Tipos gerados voltaram ao conteúdo original após reversão.
5. **Arquivos removidos:** nenhum arquivo pré-existente. O teste experimental do gravador foi descartado antes da entrega.
6. **Problema confirmado:** consulta da venda e do preenchimento solicitava `legal_entity_id`, campo interno sem SELECT para authenticated. A consulta falhava antes de chegar ao INSERT. A explicação anterior de INSERT revogado não se confirmou: a inspeção final encontrou INSERT existente e a fábrica original passou com a sessão real.
7. **Correções:** retirada da coluna interna e do fallback nos dois caminhos. Durante a investigação foi criada uma operação técnica em 0570; após encontrar a causa exata, 0571 removeu a função, o papel e seus grants. Ambas permanecem imutáveis no histórico, sem efeito final sobre permissões ou registros. A primeira tentativa de 0570 falhou na transferência de proprietário e foi revertida integralmente pela ferramenta; a segunda aplicou. Não há necessidade de usar a operação experimental.
8. **Validações:** `permissions:check` sem achados; `help:coverage` 259/259; `git diff --check` sem erros; compilação automática `build OK`; ESLint dirigido com zero erros e nove avisos antigos (tamanho e any). Não foi disparado verify integral, build manual ou workflow de CI.
9. **Testes:** 17 aprovados em cinco arquivos: 7 PostgreSQL descartável, 4 compra/fornecedor, 4 criação avulsa preexistentes, 1 itens aceitos preexistente e 1 catálogo da Ajuda. O teste do fornecedor foi reproduzido antes da correção com `permission denied for table contracts` ao solicitar a coluna interna. Os testes SQL reproduzem a negação de coluna e cobrem permitido, sem chave, deny, outro workspace e inativo; aplicam 0570/0571 e confirmam retirada dos objetos temporários.
10. **Banco:** nenhuma tabela, linha de negócio, policy ou permissão de cargo alterada. Consulta final: função/role experimentais ausentes, coluna interna não legível e coluna contratante legível para authenticated. Histórico 0570/0571 aplicado e mantido.
11. **Segurança:** cliente do usuário/RLS e gates atuais preservados. Nenhum campo interno foi liberado para usuários ou acesso público. Nenhuma credencial nova ou exposta.
12. **UX/acessibilidade:** formulário existente mantido sem redesign. Playwright autenticado abriu Contratar fornecedor e cancelou, sem pageerror. Não houve mudança de rótulos, foco ou componentes.
13. **Limitações:** SQL usa claims de fixture, não login GoTrue. Navegador usou sessão real do solicitante: reproduziu SELECT antigo negado e SELECT corrigido permitido. A fábrica original inseriu uma compra sintética, mas um serviço deliberadamente inválido provocou rollback integral; consulta pelo título aleatório confirmou zero registros. Não foi salva compra definitiva pelo botão.
14. **Pendências:** CI automática ainda não confirmada, publicação não executada e artigo v12 preparado para aplicação editorial autorizada no app. Não liberar lotes de outros artigos automaticamente.
15. **Validação manual:** na venda, Aditivos e vínculos → Contratar fornecedor, escolher fornecedora e contato e Criar contrato de compra. O novo contrato deve abrir em rascunho; depois, Documento → modelo de compra → Preencher com dados do fornecedor. Isso cria um registro real e deve ser feito apenas quando for a contratação desejada.
16. **Próximo passo:** revisar a entrega/CI e autorizar publicação e atualização editorial da Ajuda. Nenhuma publicação automática foi executada.

## Evidência local

Playwright: `/tmp/browser/cria-compra/check.py` e `out.txt`.
PostgreSQL local: `TECHERP_NATIVE_PG=1 TECHERP_PG_BIN=<binário PostgreSQL local> bun run test -- src/lib/contracts/purchase-source-read-postgres.test.ts --maxWorkers=2`.
Regressão final: `bun run test -- src/lib/contracts/purchase-source-read-postgres.test.ts src/lib/contracts/purchase-from-sale.test.ts src/lib/contracts/contract-create-standalone.test.ts src/lib/contracts/contract-create-accepted-items.test.ts src/lib/help/help-catalogue.test.ts --maxWorkers=2` (com PostgreSQL local habilitado).
