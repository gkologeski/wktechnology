---
module_key: contracts
slug: regularizar-compra-existente
title: Preparar a regularização de uma compra existente
summary: Confira fontes, horas, prazos e parcelas da prestadora antes de seguir pelos documentos e registros próprios.
article_type: howto
route_pattern: /contracts/$id
min_permission: techcontracts.purchase_regularization.view.workspace
audience: internal
sort_order: 89
version: 1
is_published: true
---
# Preparar a regularização de uma compra existente

**Para que serve:** Organizar as condições confirmadas de uma compra existente, com prévia e histórico, antes de preparar documentos, cronograma e vínculos. Uma compra pode ter serviço, quantidade e prazo diferentes da venda. A preparação não se torna proposta de venda e não incorpora dados comerciais da cliente ao documento da prestadora.

**Quem pode fazer:** Exige leitura do contrato, `techcontracts.purchase_regularization.view.workspace` e leitura de conteúdo de compra (`techcontracts.purchase_proposals.view.workspace`). Registrar exige também edição da própria compra e `techcontracts.purchase_regularization.manage.workspace`. Ações posteriores mantêm suas permissões e aprovações próprias. Contratações governadas de pessoas permanecem no caminho TechHire/TechPeople.

**Onde fica:** TechContracts > Contratos > contrato de compra > **Planejamento e execução > Regularização assistida da compra**.

**Antes de começar:** Reúna as condições confirmadas da prestadora e confira quais arquivos ou versões já foram enviados. Resolva divergências na fonte; nunca use dados comerciais da cliente para completar a compra.

## Passo a passo

1. Clique em **Conferir preparação**. Leia o diagnóstico e identifique os documentos já emitidos.
2. Em **Condições**, informe apenas horas, dias úteis e datas da própria compra. Não copie automaticamente as horas ou o preço vendidos ao cliente.
3. Identifique a fonte conferida. Registre divergências nas observações; preserve o arquivo original em anexos.
4. Informe as parcelas e suas datas **previstas**. A soma não pode ultrapassar 100%. A previsão não cria vencimento, título ou pagamento e não dispensa aceite, nota fiscal ou aprovações contratuais.
5. Em **Conferência**, confira o resumo e o motivo do registro. Se ainda houver lacunas, use **Salvar preparação com pendências**.
6. Quando horas, prazo, datas, fonte e 100% das parcelas estiverem conferidos, marque a declaração de conferência e use **Registrar conferência interna**.
7. Em **Próximas ações**, abra a proposta técnica da compra e confira o cronograma. Na primeira proposta, condições conferidas e ainda vigentes sugerem horas, prazo, datas e previsões de pagamento; preencha o escopo, os marcos e os valores e confira a prévia. Uma proposta existente nunca é substituída por essas sugestões.
8. Revise os anexos e o público de cada documento antes de enviar. Documentos já enviados ou assinados exigem o fluxo de revisão ou aditivo; a preparação não sobrescreve seus bytes.
9. Confira vendas atendidas, projetos e distribuição na aba **Aditivos e vínculos**. Consulte títulos e baixas no TechFinance; não refaça lançamentos existentes para representar a preparação.

## Resultado esperado

Uma revisão interna, atribuída a quem fez a conferência, preserva as condições e o motivo. **Condições conferidas** não significa documento aprovado, contrato assinado, operação liberada ou financeiro autorizado. Cada uma dessas etapas possui seu próprio registro.

Se a compra, os vínculos ou a versão da proposta mudarem, a preparação pede nova conferência. Uma revisão concorrente não é substituída silenciosamente. O histórico permanece guardado, inclusive preparações incompletas.

## Regras e limites

- Até 24 parcelas previstas, com soma de até 100%. Uma conferência completa exige a distribuição de 100%, fonte e datas; rascunhos podem permanecer pendentes.
- Motivo de 10 a 2.000 caracteres; até 4.000 caracteres nas observações e 500 na identificação da fonte.
- As últimas 20 revisões são apresentadas na consulta; versões anteriores continuam preservadas.
- O mesmo pedido repetido não cria outra revisão. Se o conteúdo ou a origem mudar, uma nova conferência é necessária.
- Preparação interna não altera contrato, documento, assinatura, projeto, serviço, título ou pagamento.

## Erros comuns

- **Parcelas somam mais de 100%:** solicite a distribuição correta à pessoa responsável. O sistema não reduz percentuais proporcionalmente.
- **Horas dos marcos divergem do total:** concilie a fonte antes de gerar o documento. Não ajuste legendas ou valores para esconder a divergência.
- **Não consigo confirmar:** preencha as condições e a fonte; registre como pendente enquanto faltarem dados.
- **Contrato já enviado ou assinado:** use o fluxo documental de revisão ou aditivo, preservando o que foi emitido.
- **A preparação mudou:** feche e reabra para consultar a revisão atual antes de registrar outra decisão.

## Relacionados

- [Calendário e cronograma](/ajuda/contracts/calendario-cronograma-operacional)
- [Projetos e rateio da compra](/ajuda/contracts/definir-projetos-rateio)
- [Liberação e suspensão operacional](/ajuda/contracts/liberar-suspender-operacao)
