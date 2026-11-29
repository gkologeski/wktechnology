---
module_key: core
slug: acompanhar-solicitacoes-tecnicas
title: Acompanhar solicitações de escopo técnico
summary: Abra a fila de pedidos, acompanhe os prazos e consulte o escopo técnico sem acessar valores comerciais.
article_type: howto
route_pattern: /technical-scope
min_permission:
audience: internal
sort_order: 182
version: 3
is_published: true
---

# Acompanhar solicitações de escopo técnico

**Para que serve:** Organizar os pedidos de apoio técnico ligados aos negócios, seus responsáveis e suas respostas.

**Quem pode fazer:** Membro ativo com leitura em `techsales.technical_scope` ou `techsales.technical_scope_reply`. O acesso de cada pedido continua limitado ao workspace, ao escopo permitido e à atribuição do atendimento. O artigo explica o processo; sua leitura não concede essas permissões.

**Onde fica:** **Geral → Solicitações técnicas** (`/technical-scope`), no menu lateral. O Comercial também abre o pedido pela ficha do negócio.

**Antes de começar:** Confira o workspace selecionado. Um administrador deve configurar o gestor técnico e, se necessário, o substituto. O gestor precisa estar ativo e autorizado a responder. Um substituto inativo pode permanecer indicado para configuração futura, mas não recebe atribuição efetiva nem acesso.

## Passo a passo

1. Abra **Solicitações técnicas** no grupo **Geral**.
2. Confira os pedidos disponíveis para você, a prioridade e os prazos de primeira resposta e entrega do escopo. A fila distingue atraso atual de uma resposta que já aconteceu depois do prazo.
3. Abra o pedido para consultar o contexto técnico, os itens e o histórico. A visão técnica exibe somente os dados necessários ao escopo, quantidades, horas e prazos.
4. Se você for o responsável técnico autorizado, assuma o atendimento, peça complementação ou prepare a resposta. Consulte [Responder e concluir o escopo técnico](/ajuda/core/responder-escopo-tecnico).
5. Use os controles de página para consultar outros pedidos. O histórico de cada pedido também é paginado e mantém a versão que você está conferindo.
6. Se você for do Comercial e tiver permissão sobre o pedido e o negócio, complemente o contexto, ajuste os prazos com uma justificativa ou conclua o escopo pelo Comercial.
7. Quando o escopo estiver pronto, o Comercial confere a resposta e pode utilizá-la no rascunho da proposta correspondente. A aplicação é explícita e exige conferir a origem e os itens atuais.

## Resultado esperado

O pedido mantém prazo, responsável, estado e autoria da resposta. A Área Técnica participa sem precisar de acesso à ficha comercial completa. Abrir ou ler o pedido não equivale a responder ou concluir o escopo.

## Tarefas e avisos

- Cada pedido novo possui uma tarefa vinculada. Execute-a pelo próprio pedido; o estado acompanha o início, a entrega ou o cancelamento da solicitação.
- Acesso à solicitação técnica não concede acesso geral a todas as tarefas ou aos valores do negócio.
- Com os avisos técnicos ativados no workspace, a abertura e as mudanças relevantes geram avisos na central existente. O Comercial recebe o aviso de escopo pronto para continuar a proposta.
- Primeira resposta e entrega são acompanhadas separadamente. Ler a notificação não cumpre nenhum dos dois prazos.
- Um atraso pode acionar o substituto configurado, desde que esteja ativo, autorizado e com acesso limitado àquele pedido. O responsável original não é trocado automaticamente.
- E-mail e WhatsApp respeitam a configuração dos canais, as preferências e os horários permitidos. WhatsApp exige consentimento e fica limitado aos pedidos urgentes e aos atrasos previstos nas regras.
- Uma solicitação pronta ou cancelada deixa de ser mostrada como atraso ativo. O histórico da resposta permanece disponível.

## Regras e limites

- A primeira resposta e a entrega são definidas em cada solicitação; a primeira resposta deve estar no futuro e até o prazo de entrega. Não existe um prazo padrão que substitua essas escolhas.
- Um membro inativo, de outro workspace ou com negação explícita não recebe acesso por estar indicado no cadastro.
- A permissão de resposta não concede leitura de valores, margem, descontos, documentos comerciais ou condições da prestadora.
- O Comercial pode responder por conta própria. Essa conclusão é identificada como **Comercial**, sem atribuir validação à Área Técnica.
- As respostas e alterações preservam histórico. Uma alteração concorrente exige atualizar o pedido antes de continuar.
- A fila não envia documentos ao cliente ou à prestadora, não cria contratos e não gera pagamentos ou recebimentos.
- A prioridade orienta a fila e os avisos configurados. Ela não dispensa consentimento, limites de envio ou horário de silêncio, nem confirma que uma mensagem foi entregue.

## Erros comuns

- **Não vejo Solicitações técnicas:** confirme as permissões de leitura no workspace. Acesso ao TechSales ou ao TechProjects, sozinho, não libera os pedidos.
- **Gestor indisponível:** peça a um administrador autorizado para conferir o responsável técnico, o vínculo ativo e a permissão de resposta.
- **Nenhum pedido disponível:** a lista pode estar vazia ou os pedidos existentes podem estar fora do seu acesso. Uma falha de consulta é exibida como erro, não como confirmação de ausência.
- **O pedido mudou:** atualize a tela, confira a nova versão e repita a ação desejada. Não envie uma resposta antiga sobre uma revisão mais recente.

## Relacionados

- [Responder e concluir o escopo técnico](/ajuda/core/responder-escopo-tecnico)
- [Ativar avisos e acompanhamento do escopo técnico](/ajuda/core/ativar-avisos-tecnicos)
- [Gerenciar propostas](/ajuda/crm/gerenciar-propostas)
- [Editar e enviar uma proposta](/ajuda/crm/editar-enviar-proposta)

## Revisões após uma resposta

Se o Comercial alterar o conteúdo técnico de uma resposta utilizada na proposta, o assistente identifica a necessidade de nova revisão. O novo pedido tem prazos próprios e mantém a referência ao anterior; ele não reabre nem substitui a resposta já entregue. Acompanhe o novo pedido na mesma fila, com tarefa e avisos conforme as regras do workspace.

A contribuição da Área Técnica e a última edição do Comercial são identificadas separadamente. A conclusão própria do Comercial, quando autorizada e justificada, não representa validação técnica. A visão técnica continua restrita ao escopo, às quantidades, às horas e aos prazos, sem preços ou condições da cliente e da prestadora.
