---
module_key: projects
slug: operar-projeto-financeiro
title: Consultar medições e rentabilidade do projeto
summary: Consultar medições e rentabilidade do projeto no TechProjects: operação, acesso e limites comprovados no código.
article_type: howto
route_pattern: /projects/$id/financeiro
min_permission: techprojects.projects.view.own
audience: internal
sort_order: 210
version: 4
is_published: true
---
# Consultar medições e rentabilidade do projeto

**Para que serve:** O projeto permite acompanhar o que foi medido, aprovado, lançado e recebido, com os dados sensíveis permitidos.

**Quem pode fazer:** Membro ativo, no workspace ativo, com o módulo liberado e as capacidades de consulta e ação indicadas na tela. A chave de referência do menu é `techprojects.projects.view.own`; alternativas e escopos constam em [Permissões](/ajuda/projects/permissoes).

**Onde fica:** TechProjects > Projetos (`/projects/$id/financeiro`).

**Antes de começar:** Confirme o workspace e o período, confira o registro de destino e disponha da permissão para a ação. Para importações, revise a prévia antes da gravação.

## Passo a passo
1. Abra Medições e rentabilidade na ficha do projeto.
2. Confira receitas por situação e cobertura de custos no painel de rentabilidade.
3. Consulte as medições relacionadas ao projeto ou ao serviço e abra os detalhes permitidos.
4. Para preparar medição, siga o fluxo do contrato de origem; não crie uma cobrança paralela para o mesmo serviço.

## Resultado esperado
O projeto permite acompanhar o que foi medido, aprovado, lançado e recebido, com os dados sensíveis permitidos.

## Regras e limites
As medições são preparadas no contrato. Medido, aprovado, lançado e recebido são situações diferentes. Sem tarifa válida, custo/receita é desconhecido, não zero. Painéis têm permissões separadas de profitability e measurements.

## Erros comuns
- Registro indisponível ou sem permissão: confira o workspace, o escopo e a capacidade específica; não tente contornar por URL.
- Resultado diferente do esperado: confira filtros, período e confirmação da operação; uma consulta não confirma uma gravação.
- Falha ao salvar: leia a mensagem retornada, corrija os campos ou bloqueios indicados e confirme o estado antes de repetir.

## Relacionados
- [Campos e status](/ajuda/projects/campos-e-status)
- [Permissões](/ajuda/projects/permissoes)
- [Erros comuns](/ajuda/projects/erros-comuns)

![Tela: Consultar medições e rentabilidade do projeto](/help-media/projects/operar-projeto-financeiro.webp)

## Comparar o mesmo período

Use **De (competência)**, **Até (competência)** e **Moeda** acima dos dois painéis. Ambos usam o mesmo intervalo de meses completos, inicialmente o mês atual e os dois anteriores. Alterar esses campos atualiza as duas consultas.

Rentabilidade estimada e valores de **Compra, títulos e caixa** representam etapas diferentes. Títulos usam competência; caixa usa a data da baixa; o custo contratado total das compras vinculadas não recebe corte pelo período. Essas bases são indicadas na tela e não devem ser somadas. Falta de cobertura não significa custo zero; custos e compras continuam exigindo suas permissões específicas. Intervalos inválidos são sinalizados, sem gerar valores.


## Acesso ao módulo financeiro

A guia **Financeiro**, o atalho e as chamadas financeiras exigem acesso efetivo ao **TechFinance**, incluindo a licença quando configurada, além do acesso ao projeto e das permissões específicas. Ter somente permissão de rentabilidade no TechProjects não libera o módulo financeiro. Membro inativo, outro workspace e negação continuam bloqueando. Essa regra também vale ao abrir a URL diretamente.
