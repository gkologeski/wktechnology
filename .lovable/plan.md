# VOLTA-THIAGO — Restaurar o acesso de Thiago Mandrik (somente banco)

Porte: P. Estimativa: 15–25 minutos, incluindo conferência. Nenhuma alteração de código, tela, Ajuda ou publicação.

## O que encontrei

- A conta de acesso de Thiago (`thiago@mandrik.dev`) não foi apagada: continua existindo, confirmada, sem bloqueio e com senha. Por isso o novo convite acusa "usuário já existe".
- A exclusão removeu apenas o vínculo dele com a WK Technology: o registro de membro e os dois registros de papel associados (papel do workspace e papel legado de equipe).
- Continuam intactos: perfil (nome e telefone), cargo Desenvolvedor e a participação em dois projetos do TechProjects.
- Nenhum lead, contato, empresa ou negócio perdeu responsável na exclusão, e ele não tem horas lançadas; não há nada a reatribuir.
- Existe um convite pendente criado hoje às 16:43, com a Pessoa "Thiago Mandrik" selecionada, cargo Desenvolvedor e pacote "TechProjects Viewer".
- A Pessoa "Thiago Mandrik" está ativa e sem usuário vinculado. A WK exige Pessoa vinculada para ativar um colaborador, então a restauração precisa fazer esse vínculo.
- Não consegui confirmar por que ele não entrava: nos últimos três dias o registro de acessos mostra só o pedido de redefinição de senha de hoje às 16:46, sem tentativa de login recusada. A nova senha cobre o caso mais provável (senha incorreta).

## O que será feito

1. Recriar o vínculo de membro de Thiago na WK Technology: papel "membro", situação ativa, data de entrada original (29/10/2026).
2. Vincular o usuário à Pessoa "Thiago Mandrik" (a mesma escolhida no convite), pelo mecanismo oficial de vínculo, com justificativa e registro no histórico.
3. Recriar os dois registros de papel removidos (papel "membro" do workspace e da equipe).
4. Manter o cargo Desenvolvedor e os dois projetos como estão.
5. Aplicar o pacote "TechProjects Viewer", que você escolheu para ele no convite de hoje. É o único item além da restauração; se preferir não aplicar, rejeite o plano com essa observação.
6. Excluir o convite pendente.
7. Definir uma senha provisória forte, gerada na hora, e informá-la a você no chat. Recomendo que ele a troque no primeiro acesso.

Os passos 1 a 6 rodam juntos: se algum falhar, nada é alterado.

## Conferência após aplicar

- Membro ativo, Pessoa vinculada, papéis, cargo, pacote e projetos presentes; convite ausente.
- Permissões efetivas de Thiago comparadas com as de outro Desenvolvedor ativo (Adauto), para confirmar "acesso normal".
- Senha gravada e conta sem bloqueio.
- O login real com a nova senha não será testado por mim; a confirmação final é Thiago entrar.

## Fora do escopo

- Corrigir a mensagem "usuário já existe" ao reconvidar alguém removido (o cadastro de acesso permanece após a exclusão). Posso tratar depois, se quiser.
- Qualquer mudança de cargo ou permissão além do que está listado.

## Detalhes técnicos

- Usuário `25417143-f7e5-4302-894d-2596fdc6220c`; workspace `184b9435-0a9b-4334-9e89-8854dc883f5d`; Pessoa `5b78f2f1-f185-4ead-8048-5a4823a76409`; convite `6e17dfa8-a770-4a7b-b7f3-09b8cb6acb4b`.
- Uma transação: `INSERT workspace_members (role='member', status='active', joined_at='2026-10-29 14:18:24+00')`; `member_person_private.set_identity(...,'collaborator', justificativa, ator = Guilherme, origem válida)` para preencher `people.profile_id` e o histórico (o gatilho adiado `member_person_activation` exige isso no commit); `INSERT user_roles (workspace_owner_id, user_id, 'member')` e `INSERT team_members (..., 'member')` com `ON CONFLICT DO NOTHING`; `INSERT user_permission_sets` com o conjunto `77777777-0000-4000-8000-000000000001`; `DELETE workspace_invites` pelo id.
- `user_job_roles` (Desenvolvedor) e `project_members` não são tocados. `profiles.active_workspace_id` já aponta para a WK.
- Senha: `UPDATE auth.users SET encrypted_password = extensions.crypt(<senha>, extensions.gen_salt('bf', 10)), updated_at = now()` apenas para esse id. Se a ferramenta recusar escrita nesse esquema, aviso e mantenho o restante aplicado; a alternativa seria o link "Esqueci minha senha".
- Sem limite de assentos configurado (`users.max` nulo); a Pessoa não tem contratação governada, então o vínculo não é barrado.
- Registro de `access_audit_log` com a restauração (ator: Guilherme, origem: solicitação explícita).
