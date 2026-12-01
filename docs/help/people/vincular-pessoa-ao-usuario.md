---
module_key: people
slug: vincular-pessoa-ao-usuario
title: Vincular Pessoa e usuário do TechERP
summary: Conferir a identidade de colaboradores, usuários externos e contas técnicas por workspace.
article_type: howto
route_pattern: /people/$id
min_permission: techpeople.member_links.view.workspace
audience: internal
sort_order: 12
version: 2
is_published: true
---
# Vincular Pessoa e usuário do TechERP

**Para que serve:** Relacionar o cadastro profissional do TechPeople à conta que utiliza o workspace, sem duplicar a Pessoa nem conceder acesso adicional.

**Quem pode fazer:** Consultar exige **Consultar vínculo entre pessoa e membro** e acesso à Pessoa. Gerenciar exige **Gerenciar vínculo entre pessoa e membro**, administração ativa do workspace, **Gerenciar membros** e edição das Pessoas envolvidas. Negação, acesso somente leitura e restrições de campos permanecem válidos.

**Onde fica:** Configurações > Pessoas & Acesso > Membros > coluna **Pessoa no TechPeople** > **Configurar vínculo**, ou TechPeople > Pessoas > ficha > **Acesso ao TechERP** > **Gerenciar vínculo da conta**.

**Antes de começar:** Confirme o workspace, o membro e a Pessoa; tenha autorização específica para ambos os registros.

## Passo a passo

1. Confirme o workspace e a identidade do membro.
2. Abra o vínculo. Confira o cadastro atual; se estiver indisponível, peça acesso ao responsável antes de alterar.
3. Escolha **Colaborador** e pesquise a Pessoa pelo campo de seleção. Confira sua identidade; nomes e e-mails parecidos não autorizam uma associação automática.
4. Se o cadastro não existir e você puder criar Pessoas, abra o cadastro oficial. Após salvar, retorne aos Membros e selecione explicitamente a Pessoa criada.
5. Informe uma justificativa de 10 a 2.000 caracteres. Não inclua dados médicos, bancários, senhas ou documentos pessoais no motivo.
6. Confira membro, Pessoa e classificação e salve. Se outra pessoa tiver alterado o vínculo, reabra e revise; não repita a gravação sem conferir.
7. Consulte o vínculo e o histórico da alteração. Nenhum convite, admissão ou mudança de cargo é executado por essa operação.

## Resultado esperado

O vínculo e a revisão atualizada aparecem na ficha e nos Membros. A conta mantém seu estado de acesso e seus cargos; nenhuma mensagem é enviada.

## Regras e limites

### Exceções e obrigatoriedade

- **Usuário externo** e **Conta técnica** são exceções explícitas, com justificativa e histórico. Não as use para contornar o cadastro de um colaborador.
- O administrador autorizado configura **Vínculo obrigatório para colaboradores** por workspace, com motivo. Outros workspaces não são alterados.
- Com a regra ativa, novos colaboradores e reativações exigem uma Pessoa disponível ou uma exceção justificada. Contas já ativas permanecem em funcionamento enquanto são regularizadas.
- Não remova o vínculo de um colaborador ativo sem substituí-lo, inativar a conta ou registrar a classificação excepcional apropriada. Contratações governadas devem seguir o fluxo de admissão/desligamento.
- A mesma conta pode ter cadastros diferentes em workspaces diferentes, sem compartilhamento das informações profissionais.

## Convites, admissão e desligamento

No convite por link, escolha a Pessoa ou justifique a exceção antes da emissão. O aceite confirma a conta destinatária e grava o vínculo junto da ativação. Convites legados incompatíveis com a regra precisam de revisão e reemissão; não podem criar ou ativar uma conta sem essa conferência. Um convite antigo não substitui um vínculo que já foi alterado pelo administrador: revise a Pessoa e emita um convite atualizado.

Contas já existentes precisam da senha atual ou do fluxo **Esqueci minha senha** antes de aceitar o convite. O convite não redefine sua senha. Uma conta bloqueada requer regularização pelo administrador.

A admissão integrada continua vinculando a Pessoa ao usuário no aceite autenticado. No desligamento, a revogação utiliza esse vínculo explícito; se faltar vínculo, regularize antes de executar a revogação. O sistema não adivinha o usuário pelo e-mail.

## Erros comuns

- **Indisponível**: pode haver vínculo com uma Pessoa que seu perfil não pode consultar. Não crie outro cadastro para substituir às cegas.
- **Vínculo mudou**: recarregue e confira a revisão atual antes de salvar.
- **Pessoa já vinculada / contratação governada**: confirme o membro correto ou siga a admissão/desligamento; não altere IDs ou contorne permissões.
- **Convite precisa ser revisado**: o administrador deve escolher a Pessoa ou justificar a exceção e emitir um novo convite.
- **Não foi possível consultar o vínculo ou a regra**: use **Tentar novamente**. Enquanto a consulta não concluir, os controles permanecem bloqueados. Não crie outra Pessoa, não mude permissões e não refaça vínculos para resolver uma falha de carregamento.

## Relacionados

- [Administrar membros do workspace](/ajuda/core/administrar-membros-do-workspace)
- [Usar a ficha da pessoa](/ajuda/people/usar-ficha-pessoa)
- [Gerenciar acessos do vínculo na ficha](/ajuda/people/gerenciar-acessos-vinculo-na-ficha)
