# Ativação dos projetos privados — 08/12/2026

## 1. Resultado
Modo privado ativado no WK com os quatro convites expressamente aprovados pelo usuário. Porte P, previsão inicial de 20–30 minutos. Sem publicação.

## 2. Escopo
Somente dados de acesso: nenhuma alteração de cargos, regras SQL, autenticação, código de aplicação ou permissões de outros usuários/workspaces.

## 3. Arquivos criados
- Este relatório.

## 4. Arquivos alterados
- `roadmap.md`: conclusão das duas pendências de ativação e teste.

## 5. Arquivos removidos
Nenhum.

## 6. Problemas encontrados
A conta QA não poderia ser ativada no WK sem vínculo de Pessoa. As tentativas de preparação foram recusadas pelas proteções de identidade, sem persistir registros. A validação foi transferida para um workspace QA separado, sem contornar as proteções.

## 7. Correções/ajustes
O primeiro teste QA usou a conta criadora do workspace e comprovou a exceção administrativa. Para testar o Colaborador, a autoria do workspace QA foi transferida ao administrador solicitante, mantendo a conta QA como membro comum. Nenhum usuário real teve seu cargo alterado.

## 8. Validações executadas
- `bun run permissions:check`: saída 0.
- `bunx vitest run src/lib/projects/group-access.test.ts --maxWorkers=2`: 5/5 testes aprovados.
- Playwright, Chromium, viewport 1456×786, sessão real da conta isolada: administrador/criador vê os dois projetos QA; membro comum com convite de Colaborador vê somente `QA Convidado`; `/projects/<id-sem-convite>` retorna `Projeto não encontrado.`; nenhum `pageerror` nos dois percursos.
- Conferência visual das capturas de listagem e URL negada. Capturas temporárias em `/tmp/browser/project-private/`.
- No Colaborador, aba Equipe informa falta de permissão; não foi validada administração de convites por esse perfil.
- Consultas de leitura confirmaram modo privado ativo, quatro convites, quatro eventos de auditoria de convite e um de ativação.
- Consultas de limpeza confirmaram zero workspace, memberships, pacotes, Pessoas e projetos QA restantes.
- Compilação/typecheck/CI integral não executados manualmente; não houve alterações no código da aplicação. Log de compilação indisponível nesta sessão.

## 9. Testes
Nenhum teste criado/alterado; executada a suíte existente de cinco cenários de autorização de grupos. A validação real descrita acima cobre leitura com e sem convite e exceção administrativa, não certifica todas as gravações/RPCs de todos os módulos.

## 10. Banco e permissões
Ativado `project_access_settings.private_projects = true` exclusivamente no workspace WK. Novos convites `contributor`:
- Aline Wolf: Diretoria › Financeiro; Diretoria › Planejamento Estratégico; OS - InForma.
- Thiago Mandrik: Escopo Aberto - NEXiD (encerrou 24-09).

Convites existentes preservados. Nenhuma migration nem alteração de RLS/GRANT nesta entrega. Auditoria em `access_audit_log` com a autorização do solicitante. Ambiente QA e vínculos temporários removidos; a conta descartável é encerrada pelo mecanismo de sessão ao fim do turno.

## 11. Segurança e privacidade
Usada conta descartável e projetos sintéticos, sem executar ações em sessões de Aline ou Thiago. Nenhum segredo salvo no projeto. Proteções de identidade não foram desabilitadas. O banco é compartilhado pela prévia e app publicado: a ativação dos acessos já vale em ambos, sem publicar código.

## 12. UX/UI e acessibilidade
Sem alterações visuais. Conferido o estado de lista com um projeto autorizado e mensagem sem detalhes do projeto na URL não autorizada. Mobile, dark mode e auditoria ampla de acessibilidade não executados nesta ativação de dados.

## 13. Riscos remanescentes
Demais membros não administradores só acessam projetos com convite existente individual ou por grupo, mantendo o teto de permissões do cargo. Não foi feito login nas contas reais convidadas; seus quatro vínculos foram conferidos no banco.

## 14. Pendências
Nenhuma pendência de ativação ou limpeza QA. Publicação não solicitada e não executada. Aplicação editorial dos artigos preparados anteriormente não faz parte desta ativação.

## 15. Validação manual
Recarregar o TechProjects. Administrador ativo continua vendo todos os projetos. Pessoa convidada vê os projetos autorizados, conforme permissões do cargo; pessoa sem convite não vê o projeto nem abre sua URL direta. Na aba Equipe, administrador pode conferir os quatro convites acima.

## 16. Próximo passo recomendado
Revisar os convites individuais e por grupos para os demais profissionais, somente mediante nova autorização, sem concessões automáticas.