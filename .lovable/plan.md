# Equipe do projeto: "Falha" ao adicionar membro e lista vazia

Porte P · estimativa 30–40 min · sem publicar sem sua autorização.

## O que foi confirmado
- O Anderson Caldas já está na equipe do SUPORTE_BROOKS (incluído em 07/12 às 21:09), além de FS - Brooks e OS - Quantity. Adicioná-lo de novo é recusado por duplicidade.
- A gravação de membro ainda repassa o erro bruto do banco; por isso a tela mostra só "Falha" em vez de "já é membro".
- A correção que faz a lista da Equipe carregar foi feita ontem e funciona na prévia (testada: mostra Anderson e Thiago). Ela ainda não está no app publicado; lá a lista continua vazia.

## O que será feito
1. Ao adicionar membro: se a pessoa já estiver na equipe, mostrar "Esta pessoa já é membro do projeto"; demais erros com o motivo real (mesmo tratamento já usado no apontamento de horas). Aplicar também em editar e remover membro.
2. No seletor "Usuário", esconder ou desabilitar quem já é membro.
3. Após adicionar, atualizar a lista imediatamente.
4. Validar no navegador (prévia) com sua sessão, sem gravar membro novo em projeto real; atualizar contrato de permissões, `permissions:check`, commit local.
5. Publicar somente se você autorizar — é o que faz a lista aparecer no app publicado.

## Detalhes técnicos
- `src/lib/projects.functions.ts`: `addMember`/`updateMember`/`removeMember` → `throw new Error(cleanDbError(...))`, mapeando código 23505 para a mensagem de duplicidade.
- `MembersPanel` em `src/routes/_authenticated/projects.$id.tsx`: filtrar `wsMembers` pelos `user_id` já presentes; toast com `err.message`.
