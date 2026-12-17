---
module_key: contracts
slug: aninhar-contratos
title: Aninhar contratos de compra sob uma prestação
summary: Aninhar contratos de compra sob uma prestação no TechContracts, com as regras e limites disponíveis no sistema.
article_type: howto
route_pattern: /contracts/$id
min_permission:
audience: internal
sort_order: 40
version: 12
is_published: true
---
# Aninhar contratos de compra sob uma prestação
**Para que serve:** Aninhar contratos de compra sob uma prestação.
**Quem pode fazer:** Atualização dos contratos e capacidade de alterar o vínculo.
**Onde fica:** TechContracts > Contratos (/contracts/$id).
**Antes de começar:** Identificar a prestação principal e o contrato de compra correto.

## Passo a passo

### Contratar fornecedor a partir da venda
1. Na venda, abra a aba "Aditivos e vínculos" e clique em "Contratar fornecedor".
2. Escolha "Empresa (PJ)" e selecione a empresa fornecedora (e, se quiser, o contato que assina) ou escolha "Pessoa física" e selecione o profissional.
3. Clique em "Criar contrato de compra". O sistema abre o novo contrato de compra em rascunho, já aninhado à venda. Prepare o escopo e o documento próprios da compra; a proposta comercial e as condições do cliente permanecem na venda.
4. No contrato de compra, abra a aba "Documento", escolha o "Modelo de compra" e clique em "Preencher com dados do fornecedor". O texto recebe a WK como contratante e a empresa ou o profissional como contratada; a data de início fica como hoje se ainda estiver vazia.
5. Se aparecer o aviso "Complete manualmente", ajuste no texto os dados indicados e salve. Depois envie para assinatura como em qualquer contrato.

Você pode contratar o fornecedor no mesmo dia da venda ou depois; a venda continua valendo sozinha. O mesmo botão "Contratar fornecedor" também aparece na ficha do negócio, na jornada de contratação, assim que o contrato de venda existe. Na lista de Contratos, o botão "Contratar fornecedor" (ao lado de "Novo contrato") pede primeiro o "Contrato de venda" e depois segue igual.

### Aninhar um contrato de compra já existente
1. Na prestação, abra "Contratos de compra aninhados" e clique em "Aninhar contrato de compra".
2. Selecione o contrato de compra e clique em "Aninhar".
3. Se ele já estiver vinculado a outro contrato, use "Mover" e confirme a troca de vínculo.
4. Pela compra, também é possível usar "Aninhar sob contrato de prestação" ou "Alterar contrato principal".
5. Para remover, use "Desaninhar" e confirme "Desaninhar este contrato de compra do contrato de prestação?".
![Tela: Aninhar contratos de compra sob uma prestação, sem dados pessoais reais](/help-media/contracts/aninhar-contratos.webp)

## Resultado esperado
Contrato de compra associado à prestação e apresentado sob ela na listagem.

### Gerar as contas a pagar da compra assinada
1. Depois que o contrato de compra for assinado, abra a aba "Visão geral" e vá ao quadro "Contas a pagar".
2. O sistema propõe as parcelas pelas condições estruturadas de pagamento do contrato/proposta de compra (ou uma parcela única, se não houver condições). Cada parcela nasce com a descrição no padrão `Parcela N/T · <fornecedor> · <número do contrato>` (por exemplo, `Parcela 1/2 · Am It · C-202611-1816`). Revise descrição, valor e vencimento de cada parcela; adicione ou remova parcelas se precisar.
3. Quando a soma fechar o valor total do contrato, clique em "Gerar contas a pagar". As parcelas passam a aparecer no Financeiro como contas a pagar em aberto.
## Regras e limites

- Ao contratar um fornecedor, a vigência da compra já vem preenchida: começa hoje (ou na data de início da venda, se for futura) e termina no prazo mais longo entre a venda, seus aditivos ativos e o projeto ligado. Ajuste as datas se o fornecedor entregar antes.
- "Gerar contas a pagar" exige permissão de criar lançamentos financeiros; quem não tem vê apenas o aviso de que o Financeiro precisa confirmar.
- As contas a pagar só são geradas com o contrato assinado e o valor total preenchido, a soma das parcelas precisa fechar exatamente esse valor e cada contrato gera uma única vez.
- "Contratar fornecedor" exige permissão de criar contratos; o botão não aparece para quem não tem.
- A empresa WK usada na criação e no preenchimento do modelo vem do campo **Empresa contratante** da venda ou da compra. Não é necessário liberar campos internos nem alterar permissões de cargos para essa leitura; criar e editar contratos continuam exigindo seus acessos próprios.
- O contato precisa ser da empresa escolhida. Pessoa física deve ser um contato sem empresa vinculada.
- "Preencher com dados do fornecedor" só aparece em contratos de compra em rascunho, para quem pode editar contratos, e substitui o texto atual.
- Compra representa a WK como contratante do profissional; prestação representa a WK prestadora.
- Compra não aninha outra compra ou prestação neste card. Aditivos têm painel próprio.
- Autovínculo é impedido. Mover exige confirmação.
- A apresentação de margem não equivale a faturamento ou recebimento.

## Erros comuns
"Você não tem permissão para alterar este vínculo": revise seu acesso. Não confunda o contrato principal de um aditivo com o pai de uma compra.

## Relacionados
- [Vincular aditivos](/ajuda/contracts/vincular-aditivo)
- [Vinculação de contratos](/ajuda/contracts/revisar-vinculacao)

## Uma compra que atende várias vendas

Às vezes o mesmo fornecedor executa trabalho de mais de uma venda — por exemplo, um contrato de consultoria e um aditivo de horas, cada um com seu negócio.

1. Abra o contrato de compra e vá em **Aditivos e vínculos**.
2. No quadro **Vendas atendidas**, a venda de criação aparece como **Principal**.
3. Em **Adicionar venda**, busque pelo título ou número do outro contrato (ou aditivo) de venda e clique em **Incluir**.
4. Cada venda disponível mostra o negócio visível ligado e suas próprias datas. A lista não confirma cobertura de relações ocultas nem altera a vigência da compra. Confira a vigência no fluxo próprio do contrato.

Ao criar pelo botão **Contratar fornecedor**, você já pode informar uma **Outra venda atendida**. Na ficha de cada venda, a compra aparece em **Contratos de compra que também atendem esta venda**. Para remover um vínculo adicional, use o ícone de desligar e confirme. Só quem pode alterar o contrato de compra inclui ou remove vendas.

## Projetos atendidos e rateio interno

Na compra, abra **Aditivos e vínculos > Projetos atendidos e rateio**. O quadro relaciona os projetos e negócios autorizados sem trocar as origens do contrato ou copiar documentos e preços entre cliente e prestadora. Na ficha do projeto, **Compras associadas ao projeto** oferece o retorno ao contrato, conforme acesso.

Percentuais, saldo e histórico só aparecem com acesso específico ao rateio interno. A distribuição é explícita: campo vazio significa não distribuído, e o saldo permanece **A distribuir**. Um rateio parcial não equivale a custo realizado, pagamento ou cobrança. A operação não recalcula a rentabilidade existente.

Se algum destino deixar de estar disponível, a edição do plano completo fica bloqueada. Falha de consulta é exibida com nova tentativa, não como ausência de vínculos. Mudança de origem ou de vínculos pede revisão; nenhuma distribuição é completada pelas horas vendidas.

[Veja o passo a passo de projetos e rateio](/ajuda/contracts/definir-projetos-rateio).
