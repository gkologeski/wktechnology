---
module_key: projects
slug: rentabilidade-compras
title: Conferir compras, títulos e caixa por projeto
summary: Consulte custos distribuídos e margens sem duplicar contrato, títulos, medições ou pagamentos.
article_type: howto
route_pattern: /projects/$id/financeiro
min_permission: techprojects.profitability.view.workspace
audience: internal
sort_order: 86
version: 1
is_published: true
---
# Conferir compras, títulos e caixa por projeto

**Para que serve:** Consultar a parcela de compras explicitamente distribuída ao projeto e confrontar os registros financeiros disponíveis. Valor contratado, títulos por competência e caixa por data de pagamento são camadas distintas: não são somados entre si.

**Quem pode fazer:** Exige leitura do projeto, `techprojects.profitability.view.workspace` e `techcontracts.purchase_allocations.view.workspace`. Cada compra e fonte financeira precisa continuar acessível no seu escopo. Dados de títulos e baixas respeitam permissões e restrições de campos do TechFinance. Consultar projetos não concede acesso econômico às compras.

**Onde fica:** TechProjects > Projetos > ficha > **Medições e rentabilidade > Compra, títulos e caixa**.

**Antes de começar:** Confira os rateios das compras e as origens dos títulos. Escolha uma moeda e um período de até 366 dias; fontes desconhecidas ou ocultas não são valores iguais a zero.

## Passo a passo

1. Na compra, confira a distribuição em **Aditivos e vínculos > Projetos atendidos e rateio**. Uma compra sem distribuição não é dividida automaticamente pelas horas vendidas.
2. Abra a ficha do projeto e depois **Medições e rentabilidade**.
3. No quadro **Compra, títulos e caixa**, escolha período e moeda.
4. Confira o custo contratado distribuído separadamente dos títulos lançados e das baixas.
5. Leia os avisos de cobertura antes de interpretar a margem. Origem indisponível, distribuição pendente, moeda diferente ou vínculos conflitantes não se tornam zero.

## Resultado esperado

Uma consulta interna mostra as camadas disponíveis e seus avisos de cobertura, sem gravar dados. A margem consolidada só aparece quando a origem e os valores necessários estão integralmente disponíveis.

## Regras e limites

- **Contratado:** utiliza o valor da compra e os percentuais explícitos do rateio atual. Não é custo realizado nem caixa pago.
- **Títulos:** considera a competência do lançamento, com cada título contado uma vez, mesmo quando vários vínculos apontam para ele.
- **Caixa:** considera baixas na data do pagamento, separadas dos títulos a pagar e receber.
- **Distribuição por negócio:** é opcional e relativa à parcela do projeto. Se não for informada, o custo permanece no projeto e não é repartido igualmente entre os negócios.
- **Receita compartilhada:** o rateio de uma compra não define o rateio da receita. Não há atribuição automática de receita contratual compartilhada.
- **Origem direta:** um lançamento explicitamente ligado a um projeto não recebe novamente a distribuição do contrato.
- **Cobertura incompleta:** a margem permanece desconhecida. Uma consulta limitada ou negada não aparece como total consolidado saudável.
- **Moedas:** não são somadas nem convertidas entre si nesta tela.
- A consulta aceita até 50 compras, com orçamento total de 50 projetos e 200 relações projeto-negócio nas revisões atuais. Ao exceder o limite, a tela informa a restrição; não apresenta uma margem truncada.

Esta consulta não cria medições, lançamentos ou pagamentos e não altera tarifas, horas, documentos ou rateios. Para corrigir a origem, use o fluxo correspondente com sua justificativa e autorização.

## Erros comuns

- **O quadro não aparece:** confira as permissões de rentabilidade e rateio, além da leitura do projeto.
- **Sem cobertura:** confira vínculos, parcelas e acesso às fontes. Não significa lucro zero.
- **Precisa de revisão:** revise a compra e seus destinos antes de usar a distribuição.
- **Limite seguro de consulta:** reduza o escopo ou confira os vínculos; o sistema não apresenta margem de um conjunto truncado.

## Relacionados

- [Definir projetos e rateio](/ajuda/contracts/definir-projetos-rateio)
- [Rentabilidade na ficha do negócio](/ajuda/crm/consultar-rentabilidade-negocio)
- [Permissões do TechProjects](/ajuda/projects/permissoes)
