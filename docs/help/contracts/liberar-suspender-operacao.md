---
module_key: contracts
slug: liberar-suspender-operacao
title: Registrar liberação, início e suspensão operacional
summary: Registre decisões e datas reais com responsável e motivo, sem substituir assinatura ou liberar financeiro.
article_type: howto
route_pattern: /contracts/$id
min_permission: techcontracts.operational_execution.view.workspace
audience: internal
sort_order: 91
version: 1
is_published: true
---
# Registrar liberação, início e suspensão operacional

**Para que serve:** Registrar a autorização e o acompanhamento operacional de uma prestação vinculada ao contrato. O histórico é próprio de cada compra ou venda. Não atualiza automaticamente o status de serviços ou projetos, não comprova assinatura, não satisfaz aprovações e não libera cobrança ou pagamento.

**Quem pode fazer:** Leitura exige acesso ao contrato e `techcontracts.operational_execution.view.workspace`. Decidir exige também edição do registro e `techcontracts.operational_execution.manage.workspace`. O responsável é escolhido entre membros ativos do mesmo workspace. Não há substituição automática por nome, ativação de membro inativo ou encaminhamento automático ao CEO.

**Onde fica:** TechContracts > Contratos > ficha > **Planejamento e execução > Liberação e suspensão operacional**.

**Antes de começar:** Confirme a decisão com o responsável pela área, o contrato, a data real e o motivo. Se houver cronograma, confira sua revisão antes de registrar o fato.

## Passo a passo

1. Confira o contrato e a parte correta. A liberação de uma compra não libera a venda vinculada.
2. Quando ainda não houver liberação, escolha a ação de liberação disponível.
3. Escolha explicitamente o responsável, informe a data real e o motivo. Datas futuras não são registradas como fatos já ocorridos.
4. Confirme. Para registrar o começo efetivo, use a ação de início depois da liberação.
5. Quando a execução precisar parar, registre a suspensão com data e justificativa. Para continuar, registre a retomada. As ações disponíveis acompanham o estado atual.
6. Confira o histórico: decisão, responsável, autoria, motivo, data real e referência ao cronograma usado.

## Resultado esperado

Uma nova decisão operacional registra o responsável e a autoria, com motivo e data real. O histórico anterior e a referência ao cronograma ficam preservados; repetir a mesma confirmação não duplica o evento.

## Regras e limites

Em contratos comuns, um usuário autorizado pode registrar a decisão operacional com assinatura pendente. A assinatura permanece pendente, assim como retenções e aprovações do fluxo jurídico e financeiro. Isso não cria títulos, medições, parcelas ou baixas.

Contratações profissionais governadas por TechHire e legados que ainda precisam de regularização seguem seus fluxos próprios. Este quadro não contorna as condições de admissão, assinatura ou formalização. Contratos encerrados ou cancelados não oferecem novas liberações, inícios ou retomadas. Uma execução já iniciada pode ter sua suspensão registrada, preservando os fatos.

Para operar o serviço ou projeto, use também a ficha correspondente e suas ações canônicas. Este quadro é o registro de decisão da prestação do contrato; não representa uma mudança silenciosa nesses outros registros.

## Erros comuns

- **Responsável não aparece:** confirme o membership ativo no workspace; não escolha outro cadastro para contornar inativação.
- **A origem ou o cronograma mudou:** feche e reabra a ação antes de confirmar.
- **Data fora de ordem:** confirme as datas reais. A retomada não antecede a suspensão.
- **A etapa não está disponível:** confira o estado, as permissões e eventuais condições da contratação governada.
- **O faturamento continua retido:** a decisão operacional não dispensa os requisitos financeiros e documentais.

## Relacionados

- [Calendário e cronograma](/ajuda/contracts/calendario-cronograma-operacional)
- [Criar e iniciar serviço sem contrato](/ajuda/contracts/criar-servico-sem-contrato)
- [Regularizar uma compra existente](/ajuda/contracts/regularizar-compra-existente)
