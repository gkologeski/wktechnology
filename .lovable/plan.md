# ATENDE-LEAD — Atendimento do WhatsApp após a Lia e tarefas da Eduarda

Porte M, estimativa 2–3 h (implementação, testes direcionados e verificação no navegador). Nada é publicado sem sua autorização.

## Parte 1 — Conversa do WhatsApp sem responsável (o "Sim")

Diagnóstico já confirmado: quando a conversa nasce, o identificador da empresa é gravado no lugar do responsável; ao passar para "Humano atendendo", ninguém é atribuído e ninguém é avisado. Afeta 328 conversas do WK.

1. Ao criar a conversa, o responsável fica vazio (nunca a empresa).
2. Na passagem da Lia para humano: atribuir à pessoa citada pelo cliente quando o nome bate com um único usuário ativo; senão ao responsável do Lead/Contato; senão ao responsável do roteiro de atendimento; se ninguém se encaixar, a conversa vai para a fila "sem responsável" visível aos administradores.
3. Avisar o responsável na Central de notificações, uma vez por passagem.
4. Corrigir as conversas existentes que têm a empresa como responsável: limpar o campo (sem inventar dono); a conversa de +55 48 9225‑2912 é atribuída a você (pediu por Guilherme).

## Parte 2 — Eduarda Astran (Gerente Comercial)

Diagnóstico confirmado no banco: o cargo Gerente Comercial no WK só pode **ver** tarefas e notas. Não tem criar nem alterar tarefas, nem criar notas. Por isso:
- o menu "Mais" mostra só os registros (e-mail, chamada…), sem "Criar tarefa"/"Nota";
- o acompanhamento é uma tarefa, e o banco recusou ("Atividade salva, mas a tarefa de acompanhamento falhou");
- concluir uma tarefa aberta é uma alteração de tarefa, também negada.

Correção (ajuste local ao WK, sem mexer em outros workspaces nem em outros cargos):
- conceder ao Gerente Comercial: criar/alterar tarefas e criar/alterar notas no escopo próprio, e alterar tarefas da equipe (para concluir tarefas atribuídas a ela ou ao time), alinhado ao que já tem em atividades.
- não inclui excluir, exportar ou aprovar.
- verificar entrando "Ver como" Eduarda: menu com Tarefa/Nota, acompanhamento salvo, conclusão de tarefa aberta.

Pergunta implícita: outros cargos comerciais (Vendedor, Vendedor Interno) também não têm essas chaves; ficam fora deste plano salvo pedido seu.

## Detalhes técnicos

- Parte 1: `webhook-processor.server.ts` deixa de gravar `owner_id = workspace_id`; trigger `sync_responsible_columns` passa a ignorar ids que não são membros ativos; resolução do responsável do handoff num serviço único em `src/lib/whatsapp/` com testes (nome citado único, ambíguo, sem match, inativo); notificação com deduplicação por handoff; backfill por migração (`assigned_to/owner_id = null` onde valor = workspace_id).
- Parte 2: inserir em `job_role_permission_overrides` (workspace WK, role `aaaaaaaa-…0002`, effect grant): `techsales.tasks.create.own`, `techsales.tasks.update.own`, `techsales.tasks.update.team`, `techsales.notes.create.own`, `techsales.notes.update.own`, com foto de backup conforme regra RBAC; testes de permissão (permitido, sem chave, deny, outro workspace, inativo).
- Gates: `permissions:check`, testes direcionados, Ajuda atualizada se o comportamento de atendimento mudar.
