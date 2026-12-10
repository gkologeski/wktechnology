# Corrigir a mesclagem de empresas e adicionar "Mesclar" nas listagens

Porte M/G, estimativa de 4 a 6 h. Nada será publicado sem sua autorização.

## 1. Erro ao mesclar empresas (print)
Causa (conferida no banco): as duas fichas "Rádio Memory" e "Radio Memory" têm o mesmo CNPJ. O banco não aceita duas empresas ativas com o mesmo CNPJ e o mesmo responsável. Durante a mesclagem, o principal recebe o responsável do outro registro, e por um instante as duas ficam ativas e iguais. O banco recusa e mostra a mensagem técnica em inglês.

Correção:
- Arquivar o registro secundário logo no início da mesclagem, antes de copiar os campos. Assim os dois nunca ficam ativos e repetidos ao mesmo tempo.
- No "Desfazer", restaurar primeiro os dados do principal e só depois reativar o secundário, para não bater de novo.
- Trocar mensagens técnicas de banco por textos em português (ex.: "Já existe outra empresa ativa com este CNPJ e responsável").
- Na comparação, mostrar o nome do Responsável e da Empresa em vez do código (pendência da entrega anterior).

## 2. Botão "Mesclar" nas listagens
Em Empresas, Contatos, Leads e Negócios:
- Botão **Mesclar duplicados** no topo da listagem, ao lado de Exportar/Importar. Aparece só para quem tem permissão de mesclar aquele cadastro.
- Abre uma tela com as **sugestões de duplicados** daquele cadastro, em pares, mostrando o motivo de cada sugestão:
  - Empresas: mesmo CNPJ, mesmo domínio ou nome muito parecido.
  - Contatos e Leads: mesmo e-mail, mesmo telefone ou nome muito parecido.
  - Negócios: mesma empresa e nome muito parecido.
- Cada par tem o botão **Mesclar**, que abre a comparação campo a campo que já existe nas fichas.
- Depois de mesclar, o par sai da lista e a listagem se atualiza sem recarregar a página.
- A lista mostra carregando, "nenhuma sugestão" e erro com "Tentar novamente".
- Extra: com exatamente 2 registros selecionados no grid, a barra inferior também mostra **Mesclar**.

## Validação
- Mesclar as duas "Rádio Memory" e desfazer, no navegador.
- Abrir as sugestões nas quatro listagens; conta sem permissão não vê o botão e o servidor recusa.
- Testes automáticos das sugestões e da ordem da mesclagem; verificação de permissões e build.
- Artigo da Ajuda atualizado.

## Detalhes técnicos
- Nova migration recriando `merge_private.record_merge_apply`: o `UPDATE ... SET deleted_at, merged_into_id` do secundário vem antes do laço de `p_fields` (o índice `companies_owner_cnpj_uniq` ignora `deleted_at is not null`). Em `record_merge_undo`: restaurar `primary_before` antes de limpar `deleted_at` do secundário.
- Mapear `23505` em `merge.functions.ts` para uma mensagem legível.
- Nova server function `listMergeSuggestions({ entity, limit })` usando o cliente do usuário (RLS), com `assertMergeAllowed`, e correspondência normalizada (dígitos do CNPJ/telefone, e-mail em minúsculas, nome sem acentos). Volume limitado e paginado.
- Componente `MergeSuggestionsDialog` em `src/components/merge/`, reaproveitando `MergeRecordDialog` com o par preenchido; botão nas quatro rotas de listagem e ação na barra inferior com 2 selecionados.
- Contrato de permissões atualizado para os novos arquivos (chave existente `techsales.<cadastro>.merge`).
