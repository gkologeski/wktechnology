---
module_key: core
slug: consultar-e-administrar-permissoes
title: Consultar e administrar permissões
summary: Consultar e administrar permissões.
article_type: howto
route_pattern: /settings/permissions
min_permission: system.roles.view.workspace
audience: internal
sort_order: 152
version: 4
is_published: true
---
# Consultar e administrar permissões

**Para que serve:** Consultar e administrar permissões, no contexto da tela `/settings/permissions`.

**Quem pode fazer:** Membro ativo do workspace, com as permissões efetivas da tela e da ação. O gate de rota referencia `system.roles`.

**Onde fica:** Configurações ou navegação do workspace > `/settings/permissions`.

**Antes de começar:** Confirme o workspace e o contexto corretos. Tenha autorização para a operação, e não apenas para consultar a tela.

## Passo a passo
1. Abra Configurações > Pessoas & Acesso > Permissões.
2. Revise a matriz de permissões.
3. Para ajustar um recurso inteiro de uma vez em um cargo, use a linha de destaque do recurso (**Aplicar a todas as ações**) e escolha o escopo desejado (**Nenhuma**, **Meu(s)/Minha(s)**, **Da minha equipe** ou **Todos**).
   - Quando as ações do recurso estão com escopos diferentes entre si, o seletor exibe **Misto**.
   - Ações com escopo fixo (como **Criar** ou **Exportar**) mantêm seu próprio escopo fixo; ações que não oferecem o escopo escolhido recebem o maior escopo disponível abaixo dele (sem elevar o acesso).
   - Ao selecionar **Todos** ou **Nenhuma**, confirme no diálogo quantas permissões serão alteradas antes da gravação.
4. Para ajustes pontuais, altere o seletor individual de cada ação abaixo do cabeçalho do recurso (incluindo **Acesso total**, quando existir para o recurso). A barra inferior **Aplicar em massa (módulo atual)** continua disponível por cargo.
5. As alterações ficam pendentes (célula destacada e contador no topo). Clique em **Salvar alterações**, revise o resumo por cargo e confirme; **Descartar** desfaz o rascunho. Ao sair da tela com alterações pendentes, o sistema pede confirmação.
6. Consulte o painel de permissões efetivas e revise também regras de campos e modelos de acesso nos painéis correspondentes antes de concluir.

## Resultado esperado
As linhas filhas do recurso refletem o escopo escolhido como rascunho (respeitando escopos fixos e limites de cada ação); a gravação só ocorre ao salvar e é aplicada ao cargo no workspace ativo. Confira a confirmação e o estado exibidos; uma configuração gravada não prova execução no provedor externo.

## Regras e limites
Recurso system.roles. A permissão efetiva exige membership ativo, escopo correto e ausência de deny; esconder menu não protege URL/API. Edição de cargos fica restrita a owner/admin. As permissões dos cargos modelo também podem ser alteradas na matriz e valem apenas para o workspace ativo (o modelo original não muda; **Restaurar padrões** volta a ele). Renomear e excluir cargos modelo continuam bloqueados.

## Erros comuns
- Se houver acesso negado, confira membership ativo, workspace e permissões da ação; não tente contornar por URL direta.
- Se o link ou registro estiver indisponível, retorne à origem para verificar o contexto; não altere tokens para procurar outros registros.
- Em falha de gravação ou integração, verifique a mensagem antes de repetir. Não compartilhe senha, token ou dados pessoais em chamados.

## Relacionados
- [Visão geral do Core](/ajuda/core/visao-geral)
- [Permissões do Core](/ajuda/core/permissoes)

![Tela: capturar /settings/permissions com dados fictícios, ocultando tokens, segredos e dados pessoais](/help-media/core/consultar-e-administrar-permissoes.webp)
