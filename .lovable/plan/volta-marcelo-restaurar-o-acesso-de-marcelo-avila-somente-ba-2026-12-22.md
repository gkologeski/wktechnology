# VOLTA-MARCELO — Restaurar o acesso de Marcelo Avila (somente banco)

Porte: P. Estimativa: 15–25 minutos, incluindo conferência. Nenhuma alteração de código, tela, Ajuda ou publicação. Mesmo procedimento do VOLTA-THIAGO.

## O que encontrei

- A conta de acesso de Marcelo (`resolve.mkt22@gmail.com`) não foi apagada: continua existindo, confirmada, sem bloqueio e com senha.
- A exclusão removeu o vínculo dele com a WK Technology: o registro de membro e os dois registros de papel associados (papel do workspace e papel legado de equipe).
- Continuam intactos: perfil (nome "Marcelo Avila" e telefone), cargo "Vendedor" (principal) e o pacote "TechSales Viewer".
- Ele não participa de nenhum projeto do TechProjects.
- Existe um convite pendente criado hoje às 16:39, com a Pessoa "Marcelo Martins Ávila" selecionada, cargo "Vendedor Interno" e pacote "TechSales Viewer". O convite antigo, de 17/11/2026, já foi aceito e fica como histórico.
- A Pessoa "Marcelo Martins Ávila" foi criada hoje, está ativa, sem usuário vinculado e sem contratação governada. A WK exige Pessoa vinculada para ativar um colaborador, então a restauração faz esse vínculo.
- Não encontrei registro da data exata de entrada original nem da exclusão; a referência disponível é o aceite do primeiro convite, em 17/11/2026 às 11:38.
- Não confirmei se algum lead, contato, empresa ou negócio perdeu o responsável na exclusão; isso é conferido antes de aplicar (passo 1).

## O que será feito

1. Conferir se algum registro comercial ficou sem responsável por causa da exclusão. Se houver, eu paro e mostro a lista antes de qualquer alteração.
2. Recriar o vínculo de membro de Marcelo na WK Technology: papel "membro", situação ativa, data de entrada de 17/11/2026 (aceite do convite original).
3. Vincular o usuário à Pessoa "Marcelo Martins Ávila" (a mesma escolhida no convite), pelo mecanismo oficial de vínculo, com justificativa e registro no histórico.
4. Recriar os dois registros de papel removidos (papel "membro" do workspace e da equipe).
5. Manter o cargo "Vendedor" como está, conforme sua escolha. O cargo "Vendedor Interno" do convite é descartado.
6. Manter o pacote "TechSales Viewer", que ele já tem e é o mesmo do convite.
7. Excluir o convite pendente de hoje. O convite aceito em novembro não é tocado.
8. Definir uma senha provisória forte, gerada na hora, e informá-la a você no chat. Recomendo que ele a troque no primeiro acesso.

Os passos 2 a 7 rodam juntos: se algum falhar, nada é alterado.

## Conferência após aplicar

- Membro ativo, Pessoa vinculada, papéis, cargo "Vendedor" e pacote presentes; convite pendente ausente.
- Senha gravada e conta sem bloqueio.
- O login real com a nova senha não será testado por mim; a confirmação final é Marcelo entrar.
- A comparação direta de permissões efetivas com outro Vendedor provavelmente será recusada pelo banco, como no caso do Thiago; nesse caso confiro apenas que cargo e pacote entram no cálculo.

## Fora do escopo

- Corrigir a mensagem "usuário já existe" ao reconvidar alguém removido.
- Qualquer mudança de cargo ou permissão além do listado.
- O cadastro da Pessoa diz "Vendedor" em Florianópolis e o perfil se chama "Marcelo Avila"; nomes não são alterados.

## Detalhes técnicos

- Usuário `9dbd1ffe-533f-4537-80f8-fa2c08aadf89`; workspace `184b9435-0a9b-4334-9e89-8854dc883f5d`; Pessoa `1e0fa649-909c-4f2e-88bd-881293472e40`; convite pendente `069e2411-a8b4-47a8-a244-11f85428b154`; ator Guilherme `1c237fbe-079e-4eb9-a3e6-c08d85e79688`.
- Uma transação: `INSERT workspace_members (role='member', status='active', joined_at='2026-11-17 14:38:20+00', is_test_user=false)`; `member_person_private.set_identity(w, u, pessoa, 'collaborator', justificativa, ator, 'manual')` para preencher `people.profile_id` e o histórico (o gatilho adiado de ativação exige isso no commit); `INSERT user_roles (workspace_owner_id, user_id, 'member')` e `INSERT team_members (..., 'member')` com `ON CONFLICT DO NOTHING`; `DELETE workspace_invites` pelo id com `accepted_at IS NULL`, abortando se não remover exatamente uma linha; `INSERT access_audit_log` registrando a restauração (origem: solicitação explícita).
- `user_job_roles` (Vendedor, principal) e `user_permission_sets` (`11111111-0000-4000-8000-000000000001`) não são tocados. `profiles.active_workspace_id` já aponta para a WK.
- Senha: `UPDATE auth.users SET encrypted_password = extensions.crypt(<senha>, extensions.gen_salt('bf', 10)), updated_at = now()` apenas para esse id, como funcionou para o Thiago.
- Sem limite de assentos configurado; `hiring_engagements`, `hiring_preparation_requests` e `hiring_payable_schedules` não têm linhas para essa Pessoa.
