---
module_key: contracts
slug: registrar-assinatura
title: Preparar e registrar evidência de assinatura no contrato
summary: Preparar e registrar evidência de assinatura no contrato no TechContracts, com as regras e limites disponíveis no sistema.
article_type: howto
route_pattern: /contracts/$id
min_permission:
audience: internal
sort_order: 37
version: 9
is_published: true
---
# Preparar e registrar evidência de assinatura no contrato
**Para que serve:** Preparar e registrar evidência de assinatura no contrato.
**Quem pode fazer:** techcontracts.signature_evidence.view.workspace para ler; manage.workspace e capacidade do servidor para gerenciar; preparação exige também criação de esign.
**Onde fica:** TechContracts > Contratos (/contracts/$id).
**Antes de começar:** Salvar a versão final do contrato e revisar suas partes e condições.

## Passo a passo
1. Abra a aba **Aprovações e assinatura** da ficha do contrato e o quadro **Assinaturas do contrato**. A mesma operação está na jornada aberta pelo quadro **Contratação**, na lateral direita do negócio.
2. Para assinatura interna, clique em "Preparar assinatura no TechERP" e selecione os contatos para **CONTRATANTE** e **CONTRATADO**. Pesquise por nome ou e-mail. Se não existir, use **Cadastrar contato nesta busca** (exige criar e consultar contatos), informe nome/e-mail e salve para selecioná-lo. Contatos sem e-mail devem ser corrigidos no cadastro.
3. Testemunhas são opcionais: inclua **TESTEMUNHA 1** e/ou **TESTEMUNHA 2** quando necessário. Referências a testemunhas no texto são sinalizadas para revisão. Outros papéis podem ser incluídos pelo nome e associados a contatos. Todos os participantes incluídos precisam assinar; nenhum contrato será concluído apenas pelas duas partes se houver testemunha pendente.
3. Conclua a preparação, confira os nomes/e-mails e escolha **Enviar para assinatura por e-mail**. Revise os destinatários no diálogo e confirme. Acompanhe o status de cada signatário no mesmo quadro; reenvios alcançam apenas os pendentes e respeitam intervalo de 60 segundos.
4. Para assinatura externa, clique em "Registrar assinatura externa".
5. Informe "PDF assinado (até 5 MB)", "Data da assinatura", "Referência do provedor ou certificado" e "Como foi conferido". Faça a confirmação explícita antes de concluir.
![Tela: Preparar e registrar evidência de assinatura no contrato, sem dados pessoais reais](/help-media/contracts/registrar-assinatura.webp)

## Resultado esperado
Documento preparado aguardando envio/conclusão, ou evidência externa registrada para a versão conferida.

## Regras e limites
- As ações usam a versão salva do contrato.
- Preparar não é enviar nem concluir assinatura. O envio exige leitura do documento, leitura da evidência e `techcontracts.esign_send.manage.workspace`. O aceite do convite pelo serviço de e-mail não comprova entrega na caixa postal. Falhas e supressões aparecem separadamente.
- Ativar ou preencher uma data não comprova assinatura.
- Registro externo depende de conferência humana; não valida criptograficamente as assinaturas.
- Alterar conteúdo, partes ou condições exige nova evidência.

## Erros comuns
"Selecione um PDF de até 5 MB.": revise formato/tamanho.
"Sem permissão ou contrato alterado. Recarregue.": recarregue e confira a versão.
"Não foi possível guardar o PDF assinado.": tente novamente após conferir o arquivo.

Se a leitura das assinaturas apresentar erro, tente recarregar. Uma falha de consulta não significa que o contrato está sem assinatura ou que uma conferência foi perdida. Não registre outra evidência para contornar esse erro; encaminhe a falha ao suporte se persistir.

## Relacionados
- [Consultar e revogar evidências](/ajuda/contracts/revogar-evidencia)
- [Documentos de assinatura](/ajuda/contracts/gerenciar-documentos-assinatura)

Papéis e contatos são distintos; cada e-mail identifica um participante. O documento preserva um retrato dos signatários na preparação. Para mudar pessoas ou papéis depois, revogue a evidência e prepare novamente. A exclusão de um participante por outra tela é bloqueada. Documentos históricos não são alterados.

## Encaminhamento após as aprovações
Quando Jurídico e Financeiro concluem a cadeia vigente, o responsável configurado recebe tarefa e notificação para conferir as partes e enviar convites. O quadro **Próximas ações** exibe o prazo. A preparação sozinha, uma disponibilização de link ou falha/supressão de e-mail não concluem o encaminhamento: é necessário envio confirmado aos signatários pendentes ou operação ForSign efetivamente enviada da versão atual.

## Validar evidência histórica divergente
Quando uma evidência externa já concluída (por exemplo, PDF final do ForSign) aparece como **Versão anterior** porque um evento operacional histórico alterou o hash recalculado do contrato (como ativação de serviço antes da âncora histórica), use **Validar evidência histórica** no próprio item de evidência.

1. Consulte o diagnóstico com os hashes (assinado e atual), as causas prováveis identificadas, o resumo do contrato e os signatários registrados.
2. Clique em **Abrir PDF assinado original** e confronte todas as páginas com os dados atuais do contrato.
3. Se todos os termos conferirem sem alteração material não assinada, marque os 5 itens do checklist, informe justificativa (20 a 2000 caracteres), marque a confirmação final e clique em **Confirmar atestação histórica**.
4. Se houver qualquer divergência material entre o PDF e o contrato atual, selecione **Registrar divergência (exigir nova assinatura)**, justifique e confirme; a etapa permanece bloqueada para colher nova assinatura.

Regras e limites:
- Exige a permissão dedicada `techcontracts.signature_evidence.attest.workspace` (sem concessão automática a cargos) além da leitura de evidências e do contrato.
- **Revisor independente (preferido):** quando a pessoa autorizada não figurou como signatária do documento, a atestação é concluída em 1 etapa.
- **Aprovação conjunta entre signatários (segregação reduzida):** quando quem revisa também é signatário do documento, a primeira conferência grava o pedido como **Aguardando 2ª aprovação** (com aviso explícito de segregação reduzida na tela e na trilha). A etapa só é liberada depois que uma segunda pessoa distinta autorizada (outro signatário ou revisor independente) conferir o PDF, preencher o checklist e registrar justificativa própria. A mesma pessoa nunca pode aprovar duas vezes.
- Divergência material registrada por qualquer pessoa autorizada encerra imediatamente eventual pedido pendente de 2ª aprovação e mantém a etapa bloqueada para nova assinatura.
- A atestação nunca altera hashes históricos, não marca o contrato como assinado, não libera recrutamento TechHire, não cria lançamentos financeiros e não encerra tarefas financeiras automaticamente.
- Qualquer alteração posterior no contrato altera seu hash atual e invalida automaticamente tanto pedidos pendentes de 2ª aprovação quanto atestações históricas anteriores.

## Conferência histórica e privacidade

A conferência só pode ser concluída quando os dados necessários estiverem disponíveis no seu acesso. Se campos econômicos ou serviços estiverem restritos, o sistema informa **Comparação indisponível** e bloqueia a decisão e a abertura do PDF por este diálogo. Histórico não exibido não significa ausência de alterações. Procure um revisor com as permissões adequadas; não é necessário conceder administração geral.

Em compras, a contraparte aparece como **Prestadora**. Minutas e observações comerciais do cliente não fazem parte desse diagnóstico.

Uma decisão posterior de **divergência material** para a mesma evidência e versão invalida a atestação anterior e mantém a jornada pendente. O histórico permanece consultável, com a indicação de conferência superada. Uma nova atestação exige outra conferência humana explícita. Se o contrato mudar enquanto o diálogo estiver aberto, feche-o, abra novamente e confira a nova versão antes de decidir.

A atestação histórica desta rotina está disponível para contratos com empresa (PJ). Contratos com pessoa física (PF) permanecem indisponíveis para esta conferência: preserve o PDF assinado e encaminhe a regularização ao responsável. Isso não altera nem revoga a assinatura existente.
