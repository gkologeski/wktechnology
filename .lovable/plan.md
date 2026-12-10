# Mesclar cadastros semelhantes (Empresas, Contatos, Leads e Negócios)

Porte G, estimativa 10–14 h, entregue em 4 pacotes (um por cadastro). Sem publicar.

## Como vai funcionar (padrão HubSpot)
1. Na ficha do registro, menu "…" › **Mesclar**; na listagem, selecionar 2 registros › **Mesclar** na barra inferior.
2. Janela "Mesclar registros": busca o segundo registro (com sugestões de parecidos: mesmo e-mail, telefone, domínio, CNPJ ou nome semelhante).
3. Comparação lado a lado: para cada campo diferente, escolher qual valor fica. O registro principal mantém o ID.
4. Confirmação mostrando o que será movido (atividades, e-mails, negócios, contatos, arquivos, tarefas, etc.).
5. Resultado: tudo do registro secundário passa para o principal; o secundário é arquivado como "Mesclado em …" (não apagado) e a timeline registra a mesclagem.
6. **Desfazer** disponível por 30 dias, por quem mesclou ou admin.

## Regras
- Só registros do mesmo workspace e do mesmo tipo; Lead com Lead, Contato com Contato.
- Exige permissão nova **Mesclar** por cadastro (ex.: `techsales.contacts.merge`), cadastrada em Configurações › Permissões, sem conceder automaticamente a nenhum cargo; admin do workspace tem acesso. Também exige poder alterar os dois registros.
- Negócios: não mescla ganho com perdido nem negócio com contrato assinado; cotações/propostas acompanham, contratos assinados não são alterados.
- Vínculos duplicados (ex.: mesmo contato no mesmo negócio) viram um só.
- Registros de teste ("Ver como") não se misturam com reais.
- Workflows recebem o evento "registro mesclado"; nada é disparado como "criado".

## Pacotes
1. Base + Contatos (4–5 h): estrutura de mesclagem/desfazer, permissões, janela de comparação, testes.
2. Empresas (2–3 h).
3. Leads (2 h).
4. Negócios (2–3 h).
Cada pacote: testes de permitido, sem permissão, negado, outro workspace e inativo; artigo da Ajuda; validação no navegador.

## Detalhes técnicos
- Hoje não existe mesclagem no código. Referências por chave estrangeira: companies 21, contacts 25, leads 12, deals 28 — mais colunas sem FK a mapear (timeline, inbox, links de integração HubSpot/Conta Azul).
- Tabela `record_merges` (workspace_id, entity, primary_id, secondary_id, field_choices jsonb, moved_refs jsonb com cada linha alterada, merged_by, undone_at) com GRANT + RLS.
- Função SQL transacional `record_merge_apply(entity, primary, secondary, choices)` SECURITY DEFINER com checagem de `user_can_act`, membership ativo e workspace; move referências por mapa declarado por entidade e grava `moved_refs` para `record_merge_undo`.
- Secundário recebe `merged_into_id` + arquivamento, oculto das listagens e buscas.
- Server functions em `src/lib/merge/*.functions.ts`; UI em `src/components/merge/` reaproveitando `BulkActionBar`, `CompanyAvatar`/`PersonAvatar`.
- Contratos em `permission-contracts.json` e `help:coverage`.

## Optional ideas
- Relatório de possíveis duplicados por workspace.
- Mesclagem de vários (3+) de uma vez.
