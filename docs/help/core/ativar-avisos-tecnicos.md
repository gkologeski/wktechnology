---
module_key: core
slug: ativar-avisos-tecnicos
title: Ativar avisos e acompanhamento do escopo técnico
summary: Ative as regras do workspace e confira tarefas, destinatários, consentimento e disponibilidade dos canais.
article_type: howto
route_pattern: /deals/$id/technical-scope
min_permission: techsales.technical_scope.assign.workspace
audience: internal
sort_order: 184
version: 1
is_published: true
---

# Ativar avisos e acompanhamento do escopo técnico

**Para que serve:** Avisar a Área Técnica e o Comercial sobre os pedidos de escopo e seus prazos, usando a central de notificações existente.

**Quem pode fazer:** Administrador autorizado no workspace com configuração dos responsáveis técnicos e leitura, criação, edição e gerenciamento de Workflows no escopo do workspace. Também são exigidas as permissões de envio por e-mail e WhatsApp usadas pelo executor das regras. Ter apenas leitura do pedido não permite ativar ou alterar automações.

**Onde fica:** Na ficha do negócio, abra **Escopo técnico → Abrir solicitações técnicas → Responsáveis técnicos**. A fila de atendimento fica em **Geral → Solicitações técnicas**.

**Antes de começar:** Confira o workspace, o gestor e o substituto. Um substituto inativo pode permanecer indicado para uso futuro, mas não recebe avisos nem acesso enquanto estiver inativo ou sem as permissões necessárias.

## Passo a passo

1. Abra **Responsáveis técnicos** e confira os responsáveis cadastrados.
2. Em **Notificações do apoio técnico**, confira a situação dos avisos e escolha **Ativar avisos técnicos**, se tiver as permissões exigidas.
3. A ativação configura as regras daquele workspace. Os novos eventos e prazos passam a usar essas regras. Prazos já ultrapassados dos pedidos acompanhados também podem gerar um aviso atual, em lotes limitados, se continuarem pendentes. A ativação não reenvia aberturas históricas. Ela não ativa e-mail ou WhatsApp globalmente, não concede consentimento por outra pessoa e não altera cargos.
4. Use **Revisar regras na Central** para conferir as regras e a disponibilidade dos canais na NOTIFICA-CENTRAL. Ajustes de e-mail, remetente, modelo oficial, limites e preferências continuam nos controles existentes, com suas próprias permissões.
5. Cada destinatário ajusta suas preferências por **Minhas preferências de aviso**, que abre as preferências da central. A opção **Configurações → Notificações** também continua disponível. Para WhatsApp, o próprio destinatário precisa registrar um telefone válido e consentimento. A saída deve ser respeitada em todos os envios seguintes.
6. Nos pedidos, informe os prazos de primeira resposta e entrega. Marque prioridade alta quando necessário e acompanhe a tarefa e os indicadores na fila.
7. Consulte a central e o histórico de entregas para distinguir aviso no aplicativo, envio aceito pelo provedor, entrega, bloqueio, adiamento ou falha. Configuração ativa não é confirmação de entrega.

## Quando os avisos acontecem

- **Pedido aberto:** orienta o responsável a iniciar o atendimento; a tarefa e o pedido mantêm o mesmo vínculo.
- **Complementação solicitada ou fornecida:** avisa quem precisa continuar a elaboração, sem encerrar ou redefinir os prazos por simples leitura.
- **Prazo ultrapassado:** avisa sobre a primeira resposta ou a entrega pendente e pode acionar o substituto ativo e habilitado para aquele pedido.
- **Escopo pronto:** avisa o Comercial para revisar e continuar a proposta da origem correta.
- **Prazo alterado ou pedido cancelado:** considera a situação atual para evitar avisos antigos sobre um prazo substituído ou um pedido encerrado.

## Resultado esperado

As oito regras ficam disponíveis no workspace, com tarefas e indicadores ligados às solicitações. O Comercial acompanha a conclusão pela origem correta; o Técnico e o substituto autorizado recebem apenas os avisos que continuam válidos. Canais externos desligados ou sem consentimento continuam bloqueados.

## Regras e limites

- O prazo vem da solicitação. Não existe um SLA fixo que substitua a data informada.
- Ler um aviso não conclui a tarefa, não registra atendimento e não entrega o escopo.
- WhatsApp segue somente para situações urgentes ou de atraso autorizadas pelas regras, com canal pronto, consentimento, modelo aprovado, limites, qualidade e horários permitidos.
- Quando o canal não puder enviar, o fallback configurado poderá usar e-mail ou o aplicativo. Um envio cujo resultado ficou incerto não é repetido automaticamente como se tivesse falhado com certeza.
- Os conteúdos externos são neutros. O destinatário entra no TechERP para consultar o pedido que pode acessar; preços, margens, documentos e condições de cliente ou prestadora não são enviados nesses avisos.
- O substituto não recebe acesso geral ao negócio ou ao CRM. O acesso ao pedido depende da delegação, das permissões e do vínculo ativo atuais.
- As regras configuradas podem ser revisadas por usuários autorizados. Repetir a ativação não deve sobrescrever alterações feitas posteriormente sem uma revisão explícita.

## Erros comuns

- **Não aparece Ativar avisos técnicos:** confira as permissões de configuração técnica e de Workflows no workspace.
- **Avisos ativos, mas nenhum WhatsApp:** confira política do canal, consentimento do destinatário, telefone, modelo aprovado, remetente, limites e horário permitido. Ativar o fluxo não resolve esses requisitos por si só.
- **Substituto não recebe:** confirme que o cadastro selecionado está ativo e autorizado; o acesso não é concedido automaticamente pela indicação do nome.
- **Workflow alterado:** confira a regra existente antes de reconfigurar. Não substitua uma edição deliberada apenas para repetir a ativação.
- **Aviso de prazo antigo:** confira se houve reagendamento, resposta ou cancelamento; o acompanhamento usa o estado atual do pedido e não deve executar uma ocorrência vencida por alteração posterior.

## Relacionados

- [Acompanhar solicitações de escopo técnico](/ajuda/core/acompanhar-solicitacoes-tecnicas)
- [Responder e concluir o escopo técnico](/ajuda/core/responder-escopo-tecnico)
