# Avisos diretos de aprovação de contratos

A etapa vigente de uma cadeia contratual usa os encaminhamentos duráveis existentes. Prestação mantém Jurídico → Financeiro; compra usa Compras → Financeiro → Jurídico. O responsável de Compras fica em `contract_handoff_settings.purchasing_user_id` e é administrado pela mesma chave `techcontracts.handoffs.manage.workspace`, sem concessão automática.

## Regra de produção

- `contract_handoff_enqueue` aceita `approval_purchasing` e contratos de compra em revisão. Para localizar a tarefa interna, usa o negócio do contrato principal da venda ou, como fallback, o vínculo `contract_purchase_sales`; o contrato do fornecedor não herda negócio, proposta, cotação ou título da venda.
- Apenas a etapa pendente sem antecessor não aprovado é enfileirada. A atribuição, a tarefa e o sininho continuam sujeitos a membership ativo, permissões atuais, deny, workspace e geração vigente.
- `contract_handoff_tick` devolve somente os avisos de aprovação cuja notificação no app foi realmente criada naquela tentativa. Não há varredura retroativa de e-mails; reconciliação continua explícita.
- O ciclo `workflows-tick` chama `dispatchContractApprovalEmails` depois do processamento dos encaminhamentos. Não existe nova tabela de e-mails, fila, endpoint genérico ou agendamento.

## E-mail e revalidação

O modelo fixo `contract-approval-pending` contém etapa, título do contrato e link canônico `/contracts/<id>`. Não inclui valores, cláusulas, comentários privados ou destinatário fornecido pelo navegador. A chave de idempotência combina encaminhamento, tentativa e destinatário.

Antes da chamada ao provedor, o servidor relê encaminhamento, aprovação, contrato, membership e antecessores. Etapa decidida, responsável substituído, geração antiga, contrato fora de revisão ou membro inativo interrompem o envio. A substituição manual também aceita Compras, preserva tarefa, prazo e histórico e reabre uma única tentativa para o novo responsável. O retorno aceito/suprimido/falha é registrado em `contract_handoff_events` sem gravar o endereço de e-mail nem detalhes do provedor. Supressão não é retentada; falha incerta não é reenviada automaticamente e não desfaz aprovação, tarefa ou sininho. Reprocessamento manual segue a autorização existente e cria outra tentativa explícita.

## Autorização e testes

O remetente usa `contract_handoff_user_ready` em cada revalidação, inclusive no callback imediatamente anterior ao envio. Somente `service_role` pode executar essa consulta; membership e permissões efetivas atuais (incluindo deny) são conferidos pela mesma função da orquestração. Revogação entre o tick e o envio impede o e-mail sem desfazer a tarefa ou a aprovação.

A configuração usa a permissão de encaminhamentos; abrir/decidir o contrato conserva as permissões próprias. O worker só é alcançado pelo cron autenticado e não aceita destinatário, workspace ou conteúdo arbitrários. Os testes PostgreSQL cobrem as duas cadeias, deduplicação, bloqueio por inatividade/deny e os cinco cenários de acesso existentes. Testes do servidor usam provedor simulado e verificam link, idempotência, revalidação, supressão e falha sanitizada.
