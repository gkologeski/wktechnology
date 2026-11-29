---
module_key: finance
slug: operar-servico
title: Consultar e operar serviço faturável
summary: Consultar e operar serviço faturável no TechFinance: operação, acesso e limites confirmados no código.
article_type: howto
route_pattern: /services/$id
min_permission: techfinance.entries.view.own
audience: internal
sort_order: 280
version: 3
is_published: true
---
# Consultar e operar serviço faturável

**Para que serve:** Consultar e operar serviço faturável, usando os controles disponíveis nesta tela.

**Quem pode fazer:** Membro autorizado a consultar `techservice.services` (view.own, view.team ou view.workspace), sujeito ao módulo e às políticas próprias de serviços. A permissão `techfinance.entries.view` controla o atalho financeiro, mas não autoriza esta consulta. Ações exigem capacidade específica; ver [Permissões](/ajuda/finance/permissoes).

**Onde fica:** TechFinance > Financeiro > Consultar e operar serviço faturável (`/services/$id`).

**Antes de começar:** Confira o workspace e suas permissões; utilize somente registros aos quais tem acesso. Para operações externas, confirme a disponibilidade do adaptador e o modo de execução.

## Passo a passo
1. Abra o serviço a partir da listagem.
2. Confira nome, descrição, status, cadência, quantidade, preço unitário, início e fim.
3. Salve alterações somente se autorizado.
4. Confira a origem: serviços contratados seguem a ativação e o faturamento autorizados. Em serviços sem contrato, **Iniciar execução** registra apenas início e motivo; o financeiro permanece manual.
5. Exclua somente com capacidade de exclusão válida e após confirmação.

## Resultado esperado
Serviço consultado ou alterado conforme autorização, sem presumir emissão de cobrança externa.

## Regras e limites
- Cadências expostas: mensal, trimestral e anual.
- Faturar exige `techservice.billing.manage.workspace` em conjunto com as chaves financeiras verificadas na rota.
- Ações também dependem das capacidades do serviço.
- Serviço sem contrato não agenda nem gera lançamento por criação, início, conclusão ou rotina automática. Quantidade e unidade são operacionais; zero não representa preço negociado. Registre eventual pagamento ou recebimento pelo procedimento manual do TechFinance, com suas permissões próprias.

## Erros comuns
Se a tela ou ação estiver indisponível, confira permissões e acesso ao registro. Em falha de gravação, não presuma sucesso: recarregue a consulta antes de repetir. Ausência de resultados pode decorrer de filtros ou do escopo autorizado.

## Relacionados
- [Criar e iniciar serviço sem contrato](/ajuda/contracts/criar-servico-sem-contrato)
- [Campos e status](/ajuda/finance/campos-e-status)
- [Permissões](/ajuda/finance/permissoes)
- [Erros comuns](/ajuda/finance/erros-comuns)

<!-- screenshot: Consultar e operar serviço faturável; capturar apenas ambiente demonstrativo sem dados pessoais ou credenciais. -->
<!-- evidência: src/routes/_authenticated/services.$id.tsx -->

## Regularizar vínculos sem gerar outra obrigação

Um serviço operacional iniciado sem contrato pode receber uma associação posterior na própria ficha, sem perder a origem e o financeiro manual. Se a obrigação já foi registrada no TechFinance, abra o título existente e use **Associar ao contrato**, com a autorização própria. Não cadastre outro título para representar o mesmo valor. Associar um título bloqueia novas gerações automáticas de obrigações daquele contrato para evitar duplicidade, sem registrar baixa.

- [Associar contrato ao serviço](/ajuda/contracts/associar-contrato-servico)
- [Associar lançamento existente ao contrato](/ajuda/finance/associar-lancamento-contrato)
