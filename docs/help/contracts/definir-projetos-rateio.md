---
module_key: contracts
slug: definir-projetos-rateio
title: Vincular compras a projetos e definir o rateio interno
summary: Relacione projetos e distribua explicitamente a compra, preservando documentos, origens e condições das partes.
article_type: howto
route_pattern: /contracts/$id
min_permission: techcontracts.purchase_allocations.view.workspace
audience: internal
sort_order: 87
version: 3
is_published: true
---
# Vincular compras a projetos e definir o rateio interno

**Para que serve:** Relacionar uma compra a um ou mais projetos e registrar, com revisão e motivo, sua distribuição interna. Não gera custo realizado, conta a pagar, medição ou pagamento e não recalcula automaticamente a rentabilidade existente. A consulta interna em Compra, títulos e caixa utiliza o rateio explícito vigente, sem transformar a distribuição em lançamento.

**Quem pode fazer:** A consulta operacional exige leitura da compra e dos projetos no escopo dos registros. Para ver percentuais, saldo e histórico, é necessária `techcontracts.purchase_allocations.view.workspace`. Para alterar, também são necessários `techcontracts.purchase_allocations.manage.workspace`, edição da compra e acesso a todos os destinos. Membro e workspace devem estar ativos; negação e modo somente leitura impedem gravações.

**Onde fica:** TechContracts > Contratos > contrato de compra > **Aditivos e vínculos > Projetos atendidos e rateio**. A ficha do projeto mostra o retorno em **Compras associadas ao projeto**.

**Antes de começar:** Confira a compra da prestadora e os projetos corretos. A empresa do projeto pode ser o cliente enquanto a contraparte da compra é a fornecedora. Não troque essas empresas para contornar incompatibilidade. Quando há entidade legal da WK na origem do projeto, ela deve ser compatível com a compra.

## Passo a passo

1. Abra a compra e confira as **Vendas atendidas**. A venda principal e os contratos ou aditivos adicionais continuam com negócios e condições próprios.
2. Em **Projetos atendidos e rateio**, clique em **Definir projetos e rateio**. Se houver mudança na origem ou nas relações, a ação aparece como **Revisar vínculos e rateio**.
3. Na etapa **Projetos**, digite pelo menos dois caracteres e selecione os projetos existentes. Selecionar não salva nem cria um cadastro. Para preparar um novo projeto, use o cadastro oficial em outra aba e repesquise depois, mantendo o rascunho desta tela.
4. Na etapa **Percentuais**, informe a parcela da compra destinada a cada projeto. Os percentuais conhecidos podem somar até 100%. Campo vazio significa **Não distribuído**; zero informado é uma parcela explícita de 0%. O sistema não presume 100% nem usa as horas vendidas como critério.
5. Se desejar detalhar a parcela por negócio, clique em **Distribuir entre negócios (opcional)**. Esses percentuais são relativos à parcela do projeto, não ao total da compra. Os negócios devem pertencer ao projeto e a uma venda atualmente vinculada à compra. A soma dentro do projeto também não pode ultrapassar 100%.
6. Na etapa **Conferência**, revise os projetos, os percentuais, os negócios opcionais e o saldo **A distribuir**. Informe um motivo com pelo menos 10 caracteres.
7. Clique em **Confirmar vínculos e rateio**. Confira a revisão, a autoria e o motivo no quadro. Distribuição parcial permanece pendente; nenhum saldo é preenchido automaticamente.
8. Consulte a mesma compra na ficha do projeto em **Compras associadas ao projeto**, conforme seu acesso. A visão técnica não recebe percentuais, motivos ou histórico financeiro.

## Resultado esperado

Uma nova revisão registra o plano interno. Origens canônicas, documentos enviados e assinados, preços, quantidades, prazos, apontamentos e lançamentos existentes permanecem nos seus fluxos próprios. Nenhum dado comercial do cliente é incorporado ao documento da prestadora ou vice-versa.

## Regras e limites

- Cada plano aceita até 50 projetos, até 50 negócios por projeto e no máximo 200 relações projeto-negócio no total. A tela mostra o contador. Ao atingir o limite global, retire uma relação antes de incluir outra; o sistema não trunca nem redistribui o plano automaticamente.

- O percentual deve estar entre 0% e 100%, com até duas casas decimais. Entre projetos, as parcelas são explícitas; entre negócios do mesmo projeto, o detalhamento é opcional.
- É preciso informar a parcela do projeto antes de distribuí-la entre negócios. Um negócio só é oferecido quando a relação com o projeto e a venda é válida e visível.
- Selecionar projeto ou negócio não cria o vínculo por nome e não altera a origem canônica do projeto.
- A soma pode ser inferior a 100%. O saldo fica **A distribuir**, sem se tornar custo ou resultado presumido.
- Remover todos os projetos cria uma revisão sem vínculos, com motivo e histórico preservados. Isso não exclui projetos ou contratos.
- O histórico é consultado em uma página de até 20 revisões, limitada também à união de 50 projetos e 200 negócios distintos. Se a próxima revisão exceder esse limite de consulta, a tela informa que há outras revisões. Todas as revisões continuam guardadas; essa limitação da página não trunca o plano atual nem altera seu saldo.
- Para retirar uma venda utilizada em uma distribuição por negócio, revise esse rateio primeiro. O sistema impede remover relações que ainda sustentam o plano atual.
- Se um destino ficar oculto ou indisponível, a edição é bloqueada. A tela não usa a parte visível para sobrescrever vínculos que a pessoa não pode consultar.
- Uma revisão concorrente ou mudança na origem exige nova conferência. O rascunho não substitui a revisão atual silenciosamente. Feche e reabra para reler o plano antes de revisar.
- Repetir a mesma confirmação não cria outra revisão. Alterações continuam exigindo motivo, permissão e confirmação próprios.
- Custos e condições da compra são independentes da venda. O quadro não faz rateio de pagamentos nem atualização automática de receita, custo realizado ou rentabilidade.

## Erros comuns

- **A ação não aparece:** confira as duas permissões específicas, a edição da compra, o acesso aos destinos e o modo de consulta. Ler projetos não concede acesso financeiro.
- **Projeto ou negócio não aparece:** confira o workspace, o contexto e as relações existentes. Ausência de opção não comprova inexistência do registro.
- **Falha na busca:** use **Tentar novamente**. A falha não é exibida como lista vazia.
- **Percentual inválido:** informe um número entre 0% e 100%, com até duas casas decimais (por exemplo, `12,34`). Um valor como `101` ou `12,345` impede continuar. Corrija o campo; nenhum vínculo é salvo enquanto a parcela estiver inválida.
- **Soma acima de 100%:** reduza os percentuais antes de continuar; não há ajuste proporcional automático.
- **Revisão alterada por outra pessoa:** confira a mensagem e releia a revisão atual antes de repetir. Não use outra conta para contornar o bloqueio.

## Relacionados

- [Aninhar compras e relacionar vendas](/ajuda/contracts/aninhar-contratos)
- [Consultar contratos](/ajuda/contracts/consultar-contratos)
- [Operar a ficha do projeto](/ajuda/projects/operar-ficha-projeto)
- [Permissões do TechContracts](/ajuda/contracts/permissoes)
- [Permissões do TechProjects](/ajuda/projects/permissoes)

## Conferir a distribuição na rentabilidade

Na ficha do projeto, abra **Medições e rentabilidade > Compra, títulos e caixa**. Na ficha do negócio, use **Rentabilidade interna > Conferir rentabilidade**. As consultas exigem também o acesso econômico às fontes. Uma parcela sem distribuição não vira custo zero nem é repartida pelas horas vendidas.

- [Conferir compras, títulos e caixa por projeto](/ajuda/projects/rentabilidade-compras)
- [Rentabilidade interna do negócio](/ajuda/crm/consultar-rentabilidade-negocio)
