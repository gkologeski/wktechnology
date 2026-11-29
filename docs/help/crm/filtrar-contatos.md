---
module_key: crm
slug: filtrar-contatos
title: Filtrar contatos
summary: Filtrar contatos.
article_type: howto
route_pattern: /contacts
min_permission:
audience: internal
sort_order: 118
version: 7
is_published: true
---
# Filtrar contatos
**Para que serve:** Filtrar contatos.
**Quem pode fazer:** Membro ativo com TechSales licenciado. O menu não exige chave específica. Os registros disponíveis respeitam suas permissões e o escopo de acesso. Uma negativa de acesso prevalece sobre concessões.
**Onde fica:** Menu > TechSales > Contatos (`/contacts`).
**Antes de começar:** Abra o workspace correto e localize os registros.
## Passo a passo
1. Selecione uma aba da listagem, como "Sem responsável".
2. Use "Etapa do ciclo" e "Responsável".
3. Use a busca da listagem para restringir os resultados.
4. Revise os registros e ajuste a paginação.
5. Clique em **Filtros avançados** para abrir **Todos os filtros**.
6. Adicione um grupo e escolha a entidade e o campo. Os campos de Empresa, Negócio e Lead são dos registros associados ao contato, não de qualquer cadastro do workspace.
7. Para listar contatos com WhatsApp preenchido, escolha **Contato › WhatsApp › não está vazio** e clique em **Aplicar**.
8. Para separar contatos já enriquecidos dos ainda não enriquecidos, escolha **Contato › Enriquecido em › não está vazio** (já enriquecidos), **está vazio** (não enriquecidos) ou combine **a partir de** e **até** para filtrar por período.
9. Combine condições com **E** ou **OU**, duplique ou remova filtros e grupos quando necessário. Para um período, use duas condições em E: **a partir de** e **até**.
10. **Limpar tudo** no painel remove apenas os filtros avançados. Limpar a barra lateral remove os critérios laterais e os avançados.
![Tela: Filtrar contatos](/help-media/crm/filtrar-contatos.webp)
## Resultado esperado
A lista mostra apenas os resultados que atendem aos critérios e ao seu acesso.
## Regras e limites
Filtros não alteram cadastros nem concedem acesso. Estas telas oferecem abas predefinidas; não foi identificada ação de salvar visualização nelas.
- Os filtros avançados ficam na URL e são preservados ao recarregar. Ao compartilhar, cada pessoa vê somente o que suas permissões permitem.
- Os critérios avançados somam-se aos filtros laterais, à aba e à busca. A lista, a contagem, a seleção global, a fila e a exportação usam os mesmos critérios.
- Exportar exige leitura e a permissão de exportação de Contatos no escopo permitido. O botão principal, as ações e a seleção em massa usam a mesma validação no servidor; registros fora do escopo de exportação impedem a operação, sem arquivo parcial. Campos ocultos ou mascarados continuam protegidos. Trocar de conta, workspace ou acesso cancela uma exportação em preparação.
- A listagem não tem o teto de 5.000 resultados; cada exportação continua limitada a 5.000 contatos por operação. Acima desse limite, a operação é recusada sem gerar arquivo parcial.
- Registros com a mesma data ou o mesmo valor de ordenação mantêm uma sequência estável entre páginas, sem repetição causada por empate na ordenação.
- O editor é o mesmo usado no público das campanhas de WhatsApp. A listagem não aplica exclusões de campanha (telefone válido, descadastro ou contato recente).
- Até 10 grupos e 20 filtros por grupo. Todos os contatos encontrados aparecem paginados no grid com a contagem total real, sem limite de 5.000 resultados; a seleção global mantém o limite de segurança do grid (50.000).
- Entidades relacionadas e valores protegidos respeitam leitura, workspace ativo, membership ativo e deny. O botão requer leitura de Contatos no escopo próprio, time ou workspace.
## Erros comuns
Se a lista ficar vazia, remova critérios e confira a aba ativa. Erros de consulta retornam a mensagem do serviço, sem mensagem fixa nesta ação.
## Relacionados
[Permissões](/ajuda/crm/permissoes) · [Campos e status](/ajuda/crm/campos-e-status)
