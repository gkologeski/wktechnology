# Jornada comercial — assinatura de aditivos

## 1. Resultado implementado
A jornada e seu resumo usam `journey_reason` calculado no servidor para reconhecer a assinatura verificável da versão atual de um aditivo. `reason` permanece intacto para recrutamento e execução TechHire. Contextos antigos continuam compatíveis.

## 2. Escopo
Somente indicação da jornada comercial e verificação correspondente. Não altera documentos, tarefas, aprovações, faturamento, vagas, alocações ou grants de usuários. Porte M; estimativa inicial 30–45 minutos.

## 3. Arquivos criados
- `src/lib/deals/journey-signature.ts`
- `src/lib/deals/journey-signature.test.ts`
- `src/lib/deals/journey-signature-postgres.test.ts`
- `drizzle/migrations/0506_deal_amendment_signature_journey.sql`
- `drizzle/migrations/meta/0506_snapshot.json` (gerado pela ferramenta)
- Este relatório.

## 4. Arquivos alterados
- `src/components/deals/deal-contracting-journey.tsx`
- `src/components/deals/deal-contracting-journey.test.ts`
- `src/lib/hiring/signature.types.ts`
- `src/integrations/supabase/types.ts` (gerado pela ferramenta)
- `drizzle/migrations/meta/_journal.json` (gerado pela ferramenta)
- `docs/security/permission-contracts.json`
- `docs/help/crm/acompanhar-jornada-de-contratacao.md`
- `src/lib/help/official-catalogue.json`
- `roadmap.md`

## 5. Arquivos removidos
Nenhum.

## 6. Achados
A regra anterior recusava aditivos antes de avaliar sua própria evidência. A auditoria real também revelou uma pendência independente no NEXID: o PDF e a evidência ForSign 803 existem, sem revogação e com hash de arquivo correspondente, mas o fingerprint do contrato atual é diferente do fingerprint assinado. O vínculo `parent_contract_id` está vazio; não foi inventado nem alterado.

## 7. Correções
Validador comercial privado com controle de acesso existente, versão atual, PDF armazenado e validação nativa das duas partes. Vínculos ao principal, quando presentes, precisam ser de contrato principal ativo, mesmo workspace, cliente e entidade WK. Evidência alterada/revogada/parcial continua pendente. A consulta da jornada deixou de usar uma asserção não nula.

## 8. Validações executadas
- `bun run permissions:check`: aprovado, zero findings.
- `TECHERP_TEST_PG_SOCKET=/tmp/techerp-journey-test-local bunx vitest run src/lib/deals/journey-signature-postgres.test.ts src/lib/deals/journey-signature.test.ts src/components/deals/deal-contracting-journey.test.ts src/lib/deals/contracting-journey.test.ts src/lib/deals/contracting-journey.server.test.ts --maxWorkers=2`: 5 arquivos e 72 testes aprovados.
- ESLint dos arquivos alterados: zero erros; quatro avisos preexistentes de tamanho de arquivo e `any` nos testes da interface. Novos arquivos: zero erros/avisos.
- `bun run help:coverage`: 258/258 telas cobertas.
- `git diff --check`: aprovado.
- Compilação automática: `build OK`, última entrada observada em 30/11/2026 02:42:07 UTC.
- Não executados manualmente: build/typecheck/verify globais, por serem executados pela plataforma; CI integral e perf:check não executados.

## 9. Testes
23 testes PostgreSQL executam a migration e o controle `hiring_signature_access` reais num banco descartável. Dependências de identidade, permissões, fingerprint e formalização são fixtures, não uma sessão JWT real. Cobrem permitido, sem chave, deny, workspace divergente, membro inativo, falta de leitura do contrato, consulta direta à função privada, PDF ausente, revogação, versão alterada, contrato encerrado, negócio divergente, principal ativo/ausente/divergente e assinatura nativa completa/parcial/alterada. Mais três testes do seletor comercial e um teste adicionado à interface; regressões existentes incluídas.

## 10. Banco e permissões
Migration 0506 aplicada no banco do projeto. O contexto autenticado retorna `journey_reason`; a função auxiliar não recebe EXECUTE para PUBLIC, anon, authenticated ou service_role. Sem novas tabelas/policies, sem alteração de grants pessoais ou dados comerciais. A assinatura exigida pelo TechHire não foi modificada.

## 11. Segurança e privacidade
Membership ativo, workspace ativo, deny e leitura do contrato são preservados pelo controle existente. Não foram fabricados vínculos, assinaturas, evidências nem reconciliações. Nenhuma credencial gravada no projeto.

## 12. Interface e acessibilidade
Componentes, estilos e controles existentes preservados. Playwright autenticado abriu a ficha e a janela da jornada NEXID: etapa 4 e mensagem de evidência vigente ausente/alterada confirmadas. Não houve envio ou encerramento de tarefa. Não foi realizado novo redesign; mobile/dark mode não foram retestados.

## 13. Risco remanescente
Esta entrega não regulariza retroativamente um conteúdo alterado após sua assinatura. A NEXID permanece corretamente pendente até conferência humana do contrato atual versus o PDF assinado.

## 14. Pendências
- Regularização documental da NEXID: decisão humana entre restaurar fielmente o conteúdo assinado e formalizar a versão alterada. Não alterar hashes de evidência para forçar o visto.
- Ajuda v12 preparada no Markdown/catálogo; banco ainda contém v11. Aplicação editorial autorizada não executada.
- Publicação não executada.

## 15. Validação manual
Abra o negócio e a jornada. Um aditivo com prova vigente e completa deve mostrar Serviço e o visto no resumo. Remover acesso à evidência impede consideração do resultado. Documento parcial, revogado ou alterado deve manter Contrato. Na NEXID, a mensagem de pendência permanece, pois o fingerprint atual difere do assinado.

## 16. Próximo passo
Conferir o PDF ForSign 803 contra a versão atual da NEXID e escolher a regularização documental, sem dispensar automaticamente a tarefa financeira. Depois aplicar a Ajuda oficial e publicar o código, mediante decisão do usuário.