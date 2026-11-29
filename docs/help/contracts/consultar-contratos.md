---
module_key: contracts
slug: consultar-contratos
title: Consultar, filtrar e agrupar contratos
summary: Consultar, filtrar e agrupar contratos no TechContracts, com as regras e limites disponíveis no sistema.
article_type: howto
route_pattern: /contracts
min_permission:
audience: internal
sort_order: 20
version: 6
is_published: true
---
# Consultar, filtrar e agrupar contratos
**Para que serve:** Consultar, filtrar e agrupar contratos.
**Quem pode fazer:** Leitura de techcontracts.contracts no escopo dos registros.
**Onde fica:** TechContracts > Contratos (/contracts).
**Antes de começar:** Acesso ao módulo.

## Passo a passo
1. Abra TechContracts > Contratos > Contratos.
2. Escolha "Todos", "Ativos", "Em assinatura", "Vencendo em 30 dias" ou "Encerrados".
3. Use "Buscar por título ou número…" e combine "Tipo", "Status", "Empresa (contraparte)", "Contratante", "Vigência", "Período de início" e "Período de término".
4. Se desejar, agrupe por "Empresa", "Serviço", "Cargo" ou "Senioridade". "Nenhum" remove o agrupamento.
5. Abra o contrato desejado. Use "Limpar filtros" para remover os filtros.
![Tela: Consultar, filtrar e agrupar contratos, sem dados pessoais reais](/help-media/contracts/consultar-contratos.webp)

## Resultado esperado
Lista de contratos conforme filtros e acesso.

## Regras e limites
- Tipo: Prestação ou Compra.
- Busca até 200 caracteres. A consulta paginada aceita de 1 a 200 registros por página; padrão de servidor: 50.
- Agrupamentos têm consultas próprias limitadas; não representam obrigatoriamente toda a base.
- Agrupar visualmente não cria vínculo contratual.
- A presença de uma ação no cabeçalho não comprova permissão para executá-la.

## Erros comuns
Sem registros: confira filtros e acesso. Não considere uma lista vazia como inexistência de contratos no workspace.

## Relacionados
- [Criar contrato](/ajuda/contracts/criar-contrato)
- [Editar contrato](/ajuda/contracts/editar-contrato)

## Contratos legados
Contratos importados como legado aparecem na lista com o status que tinham. A situação de legado (pendente ou regularizado) é vista na ficha, no painel "Contrato legado".

## Disponibilidade das ações

A consulta exige leitura autorizada no workspace ativo. A edição de cada linha depende da capacidade de atualização daquele contrato; a troca de responsável exige também capacidade de atribuição. Durante o carregamento ou em falha da verificação, os campos permanecem sem edição. Contratos legados descartados ficam somente para consulta.

## Vínculos posteriores na ficha

Na aba Visão geral, consulte **Vínculos posteriores** para abrir serviços operacionais e lançamentos existentes associados depois. Esse quadro é interno: não altera o corpo do contrato, documentos aceitos ou pacote de assinatura. Serviços e títulos são consultados separadamente, com suas próprias permissões e escopos. Indisponibilidade não significa ausência de registros; listas limitadas indicam quando há mais vínculos. Valores e baixas são conferidos na ficha do título no TechFinance.

Quando há títulos associados por esse fluxo, novas gerações automáticas de obrigações desse contrato ficam bloqueadas para evitar duplicidade. O financeiro continua manual, com suas alçadas próprias.

- [Associar contrato ao serviço](/ajuda/contracts/associar-contrato-servico)
- [Associar lançamento existente ao contrato](/ajuda/finance/associar-lancamento-contrato)

## Projetos atendidos e rateio interno

Na compra, abra **Aditivos e vínculos > Projetos atendidos e rateio**. O quadro relaciona os projetos e negócios autorizados sem trocar as origens do contrato ou copiar documentos e preços entre cliente e prestadora. Na ficha do projeto, **Compras associadas ao projeto** oferece o retorno ao contrato, conforme acesso.

Percentuais, saldo e histórico só aparecem com acesso específico ao rateio interno. A distribuição é explícita: campo vazio significa não distribuído, e o saldo permanece **A distribuir**. Um rateio parcial não equivale a custo realizado, pagamento ou cobrança. A operação não recalcula a rentabilidade existente.

Se algum destino deixar de estar disponível, a edição do plano completo fica bloqueada. Falha de consulta é exibida com nova tentativa, não como ausência de vínculos. Mudança de origem ou de vínculos pede revisão; nenhuma distribuição é completada pelas horas vendidas.

[Veja o passo a passo de projetos e rateio](/ajuda/contracts/definir-projetos-rateio).
