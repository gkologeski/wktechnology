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
version: 6
is_published: true
---

# Vincular Pessoa e usuário do TechERP

**Para que serve:** Relacionar o cadastro profissional do TechPeople à conta que utiliza o workspace, sem duplicar a Pessoa nem conceder acesso adicional.

**Quem pode fazer:** Consultar exige **Consultar vínculo entre pessoa e membro** e acesso à Pessoa. Gerenciar exige **Gerenciar vínculo entre pessoa e membro**, administração ativa do workspace, **Gerenciar membros** e edição das Pessoas envolvidas. Negação, acesso somente leitura e restrições de campos permanecem válidos.

**Onde fica:** Configurações > Pessoas & Acesso > Membros > menu de ações (`⋯`) > **Pessoa no TechPeople…**, ou TechPeople > Pessoas > ficha > **Acesso ao TechERP** > **Gerenciar vínculo da conta**.

**Antes de começar:** Confirme o workspace, o membro e a Pessoa; tenha autorização específica para ambos os registros. O cadastro profissional e a conta de acesso são separados: criar uma Pessoa não cria nem ativa uma conta.

As imagens mostram os controles das telas publicadas, com dados pessoais ocultados e e-mail ilustrativo. Os formulários foram conferidos sem salvar vínculos nem enviar convites. Use os dados corretos do seu workspace ao executar o procedimento.

## Passo a passo

### 1. Vincular um membro existente

1. Abra **Configurações > Pessoas & Acesso > Membros** e localize o usuário correto.
2. No menu de ações (`⋯`) da linha do usuário, clique em **Pessoa no TechPeople…**. A consulta do vínculo acontece sob demanda ao abrir o painel; confira o vínculo atual antes de alterar (**Indisponível** não significa que ele esteja vazio).

![Membros: coluna Pessoa no TechPeople e ação Configurar vínculo, com dados pessoais ocultados](/help-media/people/vincular-membro-existente-lista.webp)

3. Em **Pessoa e acesso ao TechERP**, confira a **Conta** e escolha **Tipo de usuário: Colaborador**.
4. Em **Pessoa no TechPeople**, pesquise e selecione explicitamente a Pessoa correta. Nomes e e-mails parecidos não criam uma associação automática. A lista inicial traz até **200 pessoas** do workspace, em ordem de nome; se o time for maior, digite parte do nome para filtrar.
5. Se a Pessoa não existir e seu perfil permitir criá-la, use **Cadastrar pessoa pelo formulário do TechPeople**. Salve o cadastro, retorne aos Membros e selecione a Pessoa criada.
6. Preencha **Justificativa da alteração**, com 10 a 2.000 caracteres. Exemplo: “Vincular o cadastro profissional à conta de acesso conferida.” Não informe dados médicos, bancários, senhas ou documentos pessoais.
7. Revise a conta, a Pessoa e o tipo de usuário; clique em **Salvar vínculo**. Se o vínculo tiver sido alterado por outra pessoa, feche, reabra e confira a versão atual antes de salvar.

![Diálogo Pessoa e acesso ao TechERP para conferir o membro, selecionar Colaborador e Pessoa e preencher a justificativa](/help-media/people/vincular-membro-existente-formulario.webp)

8. Confira a Pessoa vinculada no painel **Pessoa no TechPeople…** ou abra sua ficha em **TechPeople > Pessoas** e localize **Acesso ao TechERP**; o cartão deve mostrar a mesma conta e seu estado de acesso.

![Ficha da Pessoa: cartão Acesso ao TechERP com a conta vinculada, estado de acesso e ações de consulta e gerenciamento](/help-media/people/conferir-pessoa-vinculada.webp)

Também é possível começar pela ficha da Pessoa em **Acesso ao TechERP > Gerenciar vínculo da conta**. Nesse caminho, a Pessoa já está definida; em **Membro do workspace**, digite parte do nome e selecione explicitamente a conta correspondente. A lista inicial traz até **200 membros**; a busca no servidor encontra também contas fora dessa primeira lista. Enquanto você estiver pesquisando outra conta, o vínculo anterior fica bloqueado para gravação até que uma nova escolha seja concluída. Para classificar um membro como usuário externo ou conta técnica, use **Configurar vínculo** na tela **Membros**.

### 2. Convidar um novo colaborador com o vínculo preparado

1. Em **Configurações > Pessoas & Acesso > Membros**, clique em **Convidar usuário**.
2. Preencha **E-mail** com o endereço do destinatário correto e escolha o **Papel** autorizado para essa pessoa.
3. Em **Tipo de usuário**, escolha **Colaborador**.
4. Pesquise e selecione a **Pessoa no TechPeople**. Quando o workspace exige vínculo, esse campo é obrigatório.
5. Se o cadastro ainda não existir e seu perfil permitir criá-lo, clique em **Cadastrar pessoa no TechPeople em outra aba**. Salve a Pessoa, retorne ao convite e selecione-a explicitamente. Criar o cadastro não envia o convite nem conclui o vínculo.
6. Escolha o **Conjunto de permissões** adequado às atividades do colaborador. O vínculo com a Pessoa não substitui essa configuração de acesso.
7. Confira e-mail, Pessoa, papel e conjunto; clique em **Enviar convite**. O sistema envia o e-mail e também apresenta o link do convite, válido por **14 dias**.

![Convite de colaborador: E-mail, Papel, Tipo de usuário, Pessoa no TechPeople, cadastro em outra aba e Conjunto de permissões](/help-media/people/convidar-colaborador-vinculado.webp)

8. O destinatário abre o convite e conclui o aceite autenticado. **O vínculo é concluído nesse aceite**, junto da ativação; preparar ou emitir o convite não comprova que o usuário já entrou no sistema.
9. Após o aceite, confira o membro e o cartão **Acesso ao TechERP** da Pessoa, como no primeiro procedimento.

Se a conta já existir, o destinatário usa sua senha atual ou **Esqueci minha senha**. O convite não redefine a senha. Para contratações que já seguem a admissão integrada, utilize o fluxo de acesso dessa admissão, evitando um segundo convite independente.

### 3. Registrar exceções para usuários externos e contas técnicas

Use uma exceção somente quando a conta não representar um colaborador que deve ter cadastro profissional. A classificação não concede permissões nem dispensa a revisão do acesso.

| Tipo de usuário     | Quando utilizar                                              | Informação necessária                         |
| ------------------- | ------------------------------------------------------------ | --------------------------------------------- |
| **Usuário externo** | Acesso externo que não corresponde a um colaborador          | Finalidade e justificativa da exceção         |
| **Conta técnica**   | Conta destinada a uma integração ou outra finalidade técnica | Finalidade técnica e justificativa da exceção |

Para um novo convite:

1. Abra **Membros > Convidar usuário** e preencha **E-mail** e **Papel**.
2. Em **Tipo de usuário**, escolha **Usuário externo** ou **Conta técnica**. O campo da Pessoa é substituído por **Justificativa da exceção**.
3. Informe a finalidade da conta, com **10 a 1.000 caracteres**. Não inclua credenciais, tokens ou dados pessoais sensíveis.
4. Escolha o **Conjunto de permissões**, revise o destinatário e clique em **Enviar convite**. O destinatário ainda precisa aceitar o convite para concluir seu acesso.

![Convite de Usuário externo: classificação explícita e campo Justificativa da exceção, sem seleção de Pessoa](/help-media/people/convidar-usuario-externo.webp)

![Convite de Conta técnica: finalidade técnica documentada em Justificativa da exceção e Conjunto de permissões separado](/help-media/people/convidar-conta-tecnica.webp)

Para um membro já existente, use **Membros > Pessoa no TechPeople > Configurar vínculo**, escolha o tipo excepcional e preencha **Justificativa da alteração**, com **10 a 2.000 caracteres**. Antes de clicar em **Salvar vínculo**, confira o efeito: **se houver uma Pessoa vinculada, salvar a exceção remove essa associação, preservando o cadastro da Pessoa e o histórico**. O estado de acesso e os cargos da conta permanecem separados dessa alteração.

## Resultado esperado

- **Vínculo manual:** a Pessoa aparece nos Membros e a conta aparece na ficha da Pessoa. A ação não envia convite, não ativa a conta e não altera cargos ou permissões.
- **Novo colaborador:** o convite é emitido com a Pessoa escolhida; o vínculo é concluído no aceite autenticado do destinatário correto.
- **Exceção:** a conta fica classificada como usuário externo ou conta técnica, com justificativa e histórico, sem exigir uma Pessoa. O papel e o conjunto de permissões continuam definindo seu acesso.

## Regras e limites

### Exceções e obrigatoriedade

- **Usuário externo** e **Conta técnica** são exceções explícitas, com justificativa e histórico. Não as use para contornar o cadastro de um colaborador.
- O administrador autorizado configura **Vínculo obrigatório para colaboradores** por workspace, com motivo. Outros workspaces não são alterados.
- Com a regra ativa, novos colaboradores e reativações exigem uma Pessoa disponível ou uma exceção justificada. Contas já ativas permanecem em funcionamento enquanto são regularizadas.
- Não remova o vínculo de um colaborador ativo sem substituí-lo, inativar a conta ou registrar a classificação excepcional apropriada. Contratações governadas devem seguir o fluxo de admissão/desligamento.
- A mesma conta pode ter cadastros diferentes em workspaces diferentes, sem compartilhamento das informações profissionais.
- Uma Pessoa pode corresponder a apenas um membro por workspace. Não crie outra Pessoa para contornar um vínculo existente.
- Vincular uma conta **Inativa** não a reativa. Cadastro, convite e vínculo de identidade também não representam admissão automática.

### Listas de membros e pessoas no vínculo

- O campo **Membro do workspace** mostra até **200 contas** por vez, em ordem de nome. Digite parte do nome para filtrar no servidor e localizar qualquer membro do workspace, inclusive fora da lista inicial. Contas inativas continuam identificadas; selecioná-las não as reativa.
- O campo **Pessoa no TechPeople** mostra até **200 pessoas** do workspace por vez, em ordem de nome. Acima disso, digite parte do nome: a busca filtra no servidor e encontra qualquer pessoa cadastrada.
- As pesquisas de membro e de Pessoa são independentes. Limpar ou editar a conta exige selecionar explicitamente uma opção antes de salvar; texto digitado sozinho não altera o vínculo.
- Uma Pessoa cujo nome seu perfil não pode consultar não aparece na lista. Por isso o mesmo cadastro pode estar visível para um administrador e oculto para outro, sem que isso indique vínculo ausente.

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
