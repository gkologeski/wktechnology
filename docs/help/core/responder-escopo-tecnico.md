---
module_key: core
slug: responder-escopo-tecnico
title: Responder e concluir o escopo técnico
summary: Solicite informações à Área Técnica, responda com autoria identificada e confira o escopo antes de utilizá-lo na proposta.
article_type: howto
route_pattern: /deals/$id/technical-scope
min_permission:
audience: internal
sort_order: 183
version: 2
is_published: true
---

# Responder e concluir o escopo técnico

**Para que serve:** Registrar a colaboração entre Comercial e Área Técnica no negócio, com escopo por serviço e resposta preservada.

**Quem pode fazer:** O Comercial autorizado no pedido e no negócio pode solicitar apoio, complementar informações e concluir o escopo pelo Comercial. A resposta técnica exige permissão em `techsales.technical_scope_reply` e atribuição ativa ao responsável ou uma delegação válida ao substituto naquele pedido. Configurar os responsáveis exige `techsales.technical_scope.assign.workspace`.

**Onde fica:** Abra o pedido em **Geral → Solicitações técnicas** ou pelo acesso a **Escopo técnico** na ficha do negócio. Durante a elaboração da proposta, a seção de escopo também permite solicitar apoio e conferir respostas compatíveis.

**Antes de começar:** Confira o negócio e a origem do documento. Os itens de uma cotação e os itens do negócio podem ser diferentes. Inclua no pedido somente contexto técnico, sem copiar preços, margens, condições comerciais ou documentos da outra parte.

## Passo a passo

1. No negócio ou no assistente da proposta, abra **Escopo técnico** e solicite apoio técnico.
2. Descreva o que precisa ser definido, confira o responsável e informe os prazos de **primeira resposta** e de **entrega do escopo**. A primeira resposta deve estar no futuro e ocorrer até o prazo de entrega.
3. Confira os itens e o escopo técnico inicial. Registre o pedido e acompanhe seu estado e histórico na mesma visão.
4. Como responsável técnico, use **Iniciar elaboração** ou peça complementação com uma mensagem objetiva. São ações expressas de atendimento; apenas abrir ou ler o aviso não registra primeira resposta. O Comercial poderá acrescentar as informações solicitadas.
5. Preencha a resposta e os campos de escopo de cada serviço. Eles incluem os dados gerais e os conjuntos próprios de Consultoria, Fábrica de Software, Outsourcing, Squad, Hunting e IA & Governança.
6. Confira o conteúdo e entregue a resposta. O histórico identifica o autor e registra a conclusão pela Área Técnica. Se o Comercial concluir o pedido por conta própria, a autoria será Comercial.
7. Como Comercial, abra a elaboração da proposta da mesma origem e escolha utilizar a resposta pronta. Confira o aviso de substituição antes de aplicar; a ação altera somente o rascunho que você está editando.
8. Revise o escopo na etapa **Conteúdo** e a prévia na etapa **Revisão**. Salve e envie a proposta pelo fluxo existente e com suas permissões atuais.

## Resultado esperado

O negócio reúne a solicitação, os prazos e a resposta identificada. O Comercial consegue continuar a proposta com o escopo conferido. A aplicação da resposta não envia a proposta, não aprova documentos e não altera versões já enviadas.

## Regras e limites

- A visão técnica é uma projeção própria. Poder responder não libera os valores ou o conteúdo completo do negócio, da cotação, da proposta ou do contrato.
- Cada serviço mantém seus próprios campos e vínculo à origem. Não se presume que dois itens com o mesmo nome representem o mesmo escopo.
- Se a origem ou seus itens mudarem, confira e atualize o pedido antes de aplicar a resposta. O sistema não deve substituir silenciosamente itens diferentes.
- A leitura do pedido não cumpre o prazo de resposta. Pedir complementação e entregar o escopo são ações expressas, com autoria e histórico.
- A tarefa vinculada acompanha o estado da solicitação. Uma marcação de leitura na central de notificações não conclui essa tarefa nem libera a proposta.
- Pedir informações ao Comercial não muda o prazo de entrega. Se for necessário ajustá-lo, registre a alteração e a justificativa no pedido.
- Após um atraso, o substituto ativo e habilitado pode ser acionado para aquele pedido. A resposta mantém o autor real, sem trocar automaticamente o responsável original ou compartilhar a ficha comercial completa.
- A conclusão pelo Comercial não se apresenta como aprovação técnica.
- Os dados de venda ao cliente e os dados de compra da prestadora continuam independentes. Uma resposta técnica não compartilha documentos ou valores de uma parte com a outra.
- Salvar a solicitação e utilizar sua resposta não cria contratos, assinaturas ou lançamentos financeiros.

## Erros comuns

- **Sem permissão para responder:** confira sua atribuição, o vínculo ativo e as permissões do workspace. Ser gestor de outra área não permite responder em nome do responsável técnico.
- **Prazo inválido:** informe os dois prazos e mantenha a primeira resposta até a entrega. Confira data, hora e fuso apresentados pelo sistema.
- **Origem incompatível:** abra a proposta da origem correta ou atualize o pedido para refletir os itens atuais. Não copie quantidades ou respostas de uma origem diferente por semelhança do nome.
- **Resposta alterada em outra sessão:** reabra o pedido e confira a versão atual antes de concluir ou aplicar.
- **Não consigo abrir a ficha comercial:** a resposta técnica pode estar disponível sem acesso à ficha completa. Utilize a visão do pedido.

## Relacionados

- [Acompanhar solicitações de escopo técnico](/ajuda/core/acompanhar-solicitacoes-tecnicas)
- [Ativar avisos e acompanhamento do escopo técnico](/ajuda/core/ativar-avisos-tecnicos)
- [Gerenciar propostas](/ajuda/crm/gerenciar-propostas)
- [Editar e enviar uma proposta](/ajuda/crm/editar-enviar-proposta)
