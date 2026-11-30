---
module_key: crm
slug: consultar-rentabilidade-negocio
title: Consultar rentabilidade interna do negócio
summary: Abra a consulta econômica na lateral do negócio sem deslocar a timeline.
article_type: howto
route_pattern: /deals/$id
min_permission: techprojects.profitability.view.workspace
audience: internal
sort_order: 94
version: 1
is_published: true
---
# Consultar rentabilidade interna do negócio

**Para que serve:** Acompanhar compras distribuídas, títulos e caixa do negócio, mantendo a timeline no centro e a consulta econômica interna fora dos documentos públicos.

**Quem pode fazer:** Exige leitura do negócio, `techprojects.profitability.view.workspace` e `techcontracts.purchase_allocations.view.workspace`. As fontes financeiras e seus campos continuam sujeitos ao acesso do usuário. A leitura técnica do escopo não concede essas permissões.

**Onde fica:** TechSales > Negócios > ficha > lateral direita > **Rentabilidade interna**.

**Antes de começar:** Confira o negócio correto e os vínculos das compras e projetos. O detalhamento de custo por negócio precisa ser explícito; horas vendidas não definem automaticamente o custo da prestadora.

## Passo a passo

1. Abra o negócio correto e clique em **Conferir rentabilidade** na lateral direita.
2. Escolha período e moeda na janela.
3. Confira **Compra, títulos e caixa** e os avisos de cobertura.
4. Para atribuir custo de compra ao negócio, confira o rateio explícito: primeiro a parcela do projeto, depois a parcela opcional do negócio dentro desse projeto.
5. Feche a janela para continuar na timeline. Abrir a consulta não grava ou altera o negócio.

## Resultado esperado

Contrato de compra, títulos e pagamentos não são somados como se fossem custos diferentes. Uma parcela sem distribuição por negócio permanece não atribuída; não há divisão automática pelas horas de venda. Ausência de permissão, fonte, percentual ou cobertura impede uma margem consolidada confiável e não é exibida como zero.

As condições comerciais da cliente não são acrescentadas ao documento da prestadora, nem as da prestadora são compartilhadas com a cliente. Esta tela é uma consulta interna com autorização própria.

## Regras e limites

- O período é de até 366 dias e cada consulta usa uma moeda.
- Uma compra pode atender vários negócios; parcelas não detalhadas permanecem não atribuídas.
- A consulta não altera percentuais, condições, documentos ou financeiro. A margem exige cobertura completa e acesso às fontes.

## Erros comuns

- **O botão não aparece:** confira as permissões de rentabilidade e rateio, além da leitura do negócio.
- **Falta distribuição:** revise a compra, o projeto e a parcela opcional do negócio. O sistema não divide custos igualmente.
- **Fonte indisponível:** confira as permissões e vínculos; a consulta não usa dados ocultos para fabricar uma margem.

## Relacionados

- [Conferir compras, títulos e caixa por projeto](/ajuda/projects/rentabilidade-compras)
- [Definir projetos e rateio](/ajuda/contracts/definir-projetos-rateio)
