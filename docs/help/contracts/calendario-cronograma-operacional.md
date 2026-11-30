---
module_key: contracts
slug: calendario-cronograma-operacional
title: Configurar calendário e cronograma próprios do contrato
summary: Calcule prazos com semana, fuso e exceções conferidos, preservando as versões documentais.
article_type: howto
route_pattern: /contracts/$id
min_permission: techcontracts.contracts.view.workspace
audience: internal
sort_order: 90
version: 1
is_published: true
---
# Configurar calendário e cronograma próprios do contrato

**Para que serve:** Planejar a execução de cada contrato com um calendário explícito. Compra e venda têm cronogramas independentes. Uma revisão operacional não altera vigência contratual, documentos enviados, jornada de trabalho das pessoas, SLAs ou condições financeiras.

**Quem pode fazer:** A leitura acompanha o acesso ao próprio contrato. Alterar exige edição desse registro, `techcontracts.operational_schedules.manage.workspace` e `techcontracts.business_calendars.view.workspace`. Criar ou revisar um calendário também exige `techcontracts.business_calendars.manage.workspace`. Membro ativo, workspace e negações continuam obrigatórios; Ver Como em modo somente leitura não grava.

**Onde fica:** TechContracts > Contratos > ficha > **Planejamento e execução > Cronograma operacional**.

**Antes de começar:** Confira o contrato da parte correta, as etapas e o período que será planejado. Tenha a lista de feriados e exceções acordadas; não use a jornada individual do TechPeople como calendário do contrato.

## Passo a passo

1. Abra o contrato da parte que deseja planejar. Não use o prazo da cliente como se fosse automaticamente o prazo da prestadora.
2. Clique em **Revisar cronograma** e selecione a versão do calendário.
3. Se necessário, use **Criar calendário**. Dê um nome claro, escolha o fuso e os dias trabalhados da semana. Cadastre cada feriado ou exceção que pretende considerar e confira a configuração antes de salvar. O sistema não importa feriados nem trata ponto facultativo como feriado automaticamente.
4. Informe a data inicial. Escolha explicitamente se esse dia deve participar da contagem, quando for trabalhado.
5. Inclua as etapas com duração e deslocamento em dias úteis. Deslocamento zero parte do primeiro dia considerado. Duas etapas com o mesmo deslocamento podem acontecer em paralelo; o sistema não presume sequência nem converte horas em dias.
6. Use **Calcular e conferir prévia**. Confira o primeiro dia útil, início e fim de cada etapa e a previsão final.
7. Informe o motivo e clique em **Salvar revisão operacional**. A gravação reconfere a prévia e a versão atual do contrato.

## Resultado esperado

O contrato passa a mostrar uma revisão de cronograma com autoria, motivo e a versão de calendário usada. Revisar o calendário não muda as datas de cronogramas já salvos. Uma nova previsão exige seleção, cálculo, conferência e gravação de outra revisão.

Sem data inicial ou sem etapas, o planejamento permanece pendente; isso não significa execução iniciada ou prazo concluído. A liberação e o início real ficam no quadro **Liberação e suspensão operacional**.

## Regras e limites

- Até 50 etapas por cronograma e 500 exceções por calendário. Deslocamento e duração têm limites exibidos e validados; não há truncagem silenciosa.
- Confira o ano e a abrangência das exceções. Um calendário com feriados de um ano não cadastra automaticamente os anos seguintes.
- Um feriado não trabalhado que caia no fim de semana não gera outro dia de folga por conta própria.
- Uma mudança na origem ou uma gravação concorrente exige nova conferência. Não reutilize a prévia de outro contrato ou de outra revisão.
- Suspender uma execução não estende o compromisso com a cliente automaticamente. Registre a suspensão e, se necessário, prepare uma revisão de cronograma e o instrumento documental cabível.

## Erros comuns

- **O botão não aparece:** confira edição do contrato, consulta de calendários e gestão de cronogramas.
- **Não há calendário:** um usuário autorizado precisa criar e conferir uma configuração do workspace.
- **A versão mudou:** feche, reabra e recalcule; o sistema preserva a revisão anterior.
- **A contagem diverge do contrato:** confira inclusão do dia inicial, semana e exceções. Não altere documentos assinados para fazer a previsão coincidir.

## Relacionados

- [Liberação e suspensão operacional](/ajuda/contracts/liberar-suspender-operacao)
- [Regularizar uma compra existente](/ajuda/contracts/regularizar-compra-existente)
- [Permissões do TechContracts](/ajuda/contracts/permissoes)
