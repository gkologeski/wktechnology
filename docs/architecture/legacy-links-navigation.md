# Legacy navigation and historical links

Candidate for the 2026-12-31 approved link repair. Published source base: 9ae87d85ab83864f214637b243ead825bf3b2041.

During an active cutover fence and explicit retention-only/navigation-only mode, GET/HEAD navigation on the known legacy/CRM/ATS hosts redirects with 302/no-store/no-referrer to the fixed canonical HTTPS origin. The page-root list comes from the published route inventory. Explicit public PDF, draft proposal PDF, acceptance attachment and shared-file paths are also navigation-only redirects; destination capability validation remains mandatory. API/webhook/server-function/MCP transports, unknown roots, encoded separators/controls and mutable methods are denied. Requests already on the canonical origin never redirect to themselves. No old renderer is invoked for navigation; no credentials are forwarded by the server.

Historic tracking and unsubscribe routes remain in their original signed retention flow, requiring existing durable confirmation before success. Provider authentication, retention keys, source write barrier and receiver deadline remain unchanged. The routing tests use fictional identifiers only, the real platform domain catalogue and server wrapper identity shim; they do not claim a hosted receipt or real-client link validation.

Deployment order: complete the mandatory permission/verify/build/performance and CI checks; publish the reviewed legacy revision; then unset only the Lovable primary-domain marker. Preserve DNS, all domain bindings, source data, permissions and inactive business schedules. Recheck the public path without following real client links. Roll back the source revision and original primary marker if the hosted checks fail; do not consume retention queues or shut down the legacy service.

Release status: prepared for certification after the specifically approved restricted gate compatibility. A green focused routing matrix is not release approval. See the local execution report in Documents/ChatGPT/TechERP/outputs/correcao-links-antigos-20261231.

## Server project binding

Before deploying this candidate, configure only the legacy server variable `TECHERP_LEGACY_PROJECT_ID` with the unchanged original Lovable project ID `68dcfa85-b6da-4030-a825-b896ca621e0c`. It is an identifier, not an authentication key; do not change the existing suppression/signing secrets. The configured binding must equal both the original signed notification project and the original retained mapping project. Missing, malformed or foreign values fail closed. Configure before code activation; old code ignores this additional variable. No production setting has been changed during preparation.

## Local preparation status

127 focal cases in seven test files passed on the Mac, with a sandbox denying external network and access to personal credentials. This is a focused diagnostic result, not full certification. The approved validator compatibility now inventories the unchanged historical migrations 0583, 0584 and 0585 with exact scope and negative tests; permissions:check passed. The baseline, historical migrations and workflows remain unchanged. Full verification/build/performance and CI are still required before release. No remote CI, push, PR, deployment, database operation or Lovable primary-marker change occurred.

## Certificação local e compatibilidade das fixtures (31/12/2026)

O gate reconhece somente os dois instaladores históricos registrados por caminho, hash e símbolos imutáveis, além do arquivo inteiro `SELECT 1;`. Os testes adversos continuam bloqueando SQL extra, caminhos/símbolos desconhecidos e contratos incompletos. Nenhuma migration, baseline, workflow ou limite foi modificado.

A primeira rodada integral encontrou fixtures anteriores aos controles de migração e 30 arquivos com formatação pendente. A formatação foi comparada por AST antes da aplicação, sem mudança de comportamento; apenas os hashes dos arquivos efetivamente formatados foram atualizados nos contratos existentes. A rejeição dos 32 controles ASCII no caminho de upload foi expressa sem uma regex recusada pelo lint, mantendo a mesma política e acrescentando casos negativos.

As fixtures passam a fornecer respostas completas de admissão/comprovante/encerramento e mocks do framework, sem substituir as barreiras reais da aplicação. No banco descartável de notificações são carregadas as definições reais e ACLs de `migration_p2_gate`; um caso adicional comprova que a barreira fechada recusa recibos assinados antes da persistência. O suporte SQL local usa o Docker descartável existente quando Postgres.app não está instalado. Um teste obsoleto que esperava projeção inline de status agora comprova retenção de todos os recibos, recusa de identidade divergente e conferência independente no banco isolado; o processamento de produção não foi alterado.

Após essas correções, 188 casos direcionados passaram. Isso é feedback específico, não substitui `verify`, `build`, `perf:check` e CI obrigatória da revisão final. A publicação permanece condicionada a esses resultados.

A CI recusou corretamente 18 testes pendentes em `controls-postgres.test.ts`: o arquivo exigia PostgreSQL nativo opt-in e era ignorado no Linux. O suporte de setup passa a executar os mesmos 18 casos com a imagem PostgreSQL já fixada no projeto quando não há opt-in nativo. Nenhum corpo ou argumento de teste, limite, workflow ou agregador foi modificado. Os 18 casos e os 74 casos de pagamentos passaram em execução local serial; a rodada integral anterior conserva registro de um timeout isolado de cinco segundos, sem esconder sua falha.
