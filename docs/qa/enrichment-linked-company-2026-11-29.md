# Enriquecimento com empresa vinculada — 29/11/2026

## 1. Resumo e status

Porte P; previsão inicial 15–25 minutos. Implementado e testado localmente; código não publicado. Ajuda versão 12 aplicada e conferida no banco e na tela. Nenhum lote real foi reenviado e nenhum crédito externo foi consumido nesta entrega.

## 2. Escopo confirmado

Quando `contacts.company_name` está vazio, resolver a empresa por `company_id`, usando `legal_name` ou `name` e, para Apollo, domínio normalizado de `domain` ou `website`. Contexto somente para consulta: não preencher nem substituir empresa textual, vínculo ou cadastro da empresa. Reutilização no motor em lote e nas entradas legadas Apollo/Lusha. Identificadores existentes continuam disponíveis.

## 3. Arquivos criados

- `src/lib/integrations/enrichment-company-context.server.ts`
- `src/lib/integrations/enrichment-company-context.test.ts`
- Este relatório.

## 4. Arquivos alterados

- `src/lib/integrations/enrichment-engine.server.ts`
- `src/lib/integrations/apollo.functions.ts`
- `src/lib/integrations/lusha.functions.ts`
- `src/lib/integrations/enrichment-job-items.test.ts`
- `docs/security/permission-contracts.json`
- `docs/help/crm/enriquecer-cadastros.md`
- `src/lib/help/official-catalogue.json`
- `roadmap.md`

## 5. Arquivos removidos

Nenhum.

## 6. Problemas encontrados na revisão

- O helper genérico de autorização perde o código do erro; não permitia distinguir uma recusa de acesso de falha transitória.
- Uma fixture de teste inferia `website` exclusivamente como `null`.
- O contrato inicial não vinculava um controle chamado pelo novo módulo.
- Dois arquivos existentes excedem a recomendação de tamanho do lint.

## 7. Correções feitas

- Controle local `canReadCompanyContext` chama a autorização existente e mantém o código: `42501` não fornece contexto; timeout/erro operacional é propagado.
- Fixture tipada explicitamente, sem cast incompatível.
- Contrato ligado ao controle executável e hashes dos arquivos atualizados; baseline intocado.
- Sem refatoração ampla dos arquivos grandes, para preservar o escopo.

## 8. Validações executadas

- `bun run permissions:check`: aprovado, nenhum achado após correção.
- `bunx vitest run src/lib/integrations/enrichment-company-context.test.ts src/lib/integrations/enrichment-job-items.test.ts src/lib/integrations/enrichment-batching.test.ts src/lib/enrichment/recent-enrichment.test.ts --maxWorkers=2`: 28 testes aprovados em 4 arquivos.
- ESLint dirigido nos 6 arquivos TypeScript envolvidos: zero erros, dois avisos de tamanho.
- `bun run help:coverage`: 258/258 telas oficiais cobertas, 450 artigos.
- `git diff --check`: aprovado.
- Compilação e tipos automáticos: entrada mais recente `build OK` em `/tmp/observability/build-errors.log`; não executados build/typecheck/verify globais manualmente, conforme execução automática do ambiente.
- `bun run perf:check`: falhou por verificação/build desatualizados ou incompletos; não certifica desempenho global.
- Playwright com sessão real: lista preenchida, seleção de uma linha, janela “Enriquecer 1 contato(s)” aberta; nenhum erro de página. Não foi clicado o botão de execução do lote. Abertura inicial do script precisou de restauração manual da sessão e ajuste dos seletores para aguardar as linhas reais, em vez dos filtros laterais.

## 9. Testes criados, alterados e impactados

10 testes novos do contexto: permitido, ausência de chave, deny, outro workspace, inativo, precedência textual, fallback de nome/website, ausência de vínculo/visibilidade e falhas de leitura/autorização. Um teste integrado novo executa o motor com pessoa sem e-mail/empresa textual, empresa vinculada visível, Apollo controlado e gravação da atualização, mantendo empresa e vínculo originais. Os demais testes são regressões existentes. Cenários de autorização controlados não equivalem a uma validação SQL com cinco contas reais.

## 10. Banco, migrations e permissões

Nenhuma migration, schema, policy, grant, papel ou permissão concedida alterados. Leitura usa cliente do usuário, `sales_area_authorize` para `techsales.companies.view`, RLS existente e filtro explícito de workspace/IDs. Ação de enriquecimento e autorização do registro mantidas nos chamadores. Somente conteúdo editorial foi gravado: atualização autorizada do artigo `crm/enriquecer-cadastros` de 11 para 12. Antes do botão de publicação editorial, comparação confirmou que esse era o único artigo pendente; resultado: 1 atualizado, 449 preservados. Leitura posterior confirmou versão 12.

## 11. Segurança e privacidade

Sem cliente privilegiado no novo contexto, credenciais em código, logs de cadastros ou acesso público. Empresas fora do workspace ou ocultas por RLS não fornecem identificadores. Apenas nome/razão social e domínio disponíveis são utilizados para a mesma finalidade de enriquecimento já autorizada. Nenhum backfill ou alteração de contatos reais nesta entrega.

## 12. UX/UI e acessibilidade

Sem mudanças visuais, novas telas ou controles. Janela existente e sua seleção confirmadas em navegador autenticado. Artigo atualizado publicado pela ação editorial existente e lido por `/ajuda/crm/enriquecer-cadastros`. Sem novo escopo visual que exija redesenho ou alteração de metadados de rotas.

## 13. Riscos remanescentes

Nome e domínio aumentam a chance de correspondência, mas não garantem presença na base do provedor. O gate global de desempenho não foi certificado. Lusha não estava conectado na janela observada. Testes usam resposta controlada de Apollo e não provam resultado ou cobrança reais.

## 14. Pendências

Publicar código e conferir a versão servida; depende de autorização. Reexecutar contatos com provedor real somente mediante ação autorizada, pois pode consumir créditos. Nenhum lote foi agendado automaticamente. Validar CI/performance globais no processo de publicação.

## 15. Como validar manualmente

Em Contatos, selecionar uma pessoa sem e-mail/LinkedIn/empresa textual, mas com nome e empresa vinculada visível. Abrir Enriquecer, manter “Preencher apenas vazios” e executar conscientemente uma vez. Conferir resumo e histórico e reabrir a ficha: empresa/vínculo devem permanecer originais; dados encontrados e data de enriquecimento seguem as regras existentes. Repetir sem permissão de empresa ou com empresa invisível: nenhum dado da empresa deve ser usado. A simulação também consulta o provedor; não é prova de chamada gratuita.

## 16. Próximo passo recomendado

Revisar esta entrega, publicar e testar um pequeno conjunto real antes de reenviar o lote anterior; não executar automaticamente.