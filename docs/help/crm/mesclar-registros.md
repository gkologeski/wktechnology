---
module_key: crm
slug: mesclar-registros
title: Mesclar registros duplicados
summary: Unir dois contatos, empresas, leads ou negócios duplicados em um só, com opção de desfazer.
article_type: howto
route_pattern: /contacts/$id
min_permission: techsales.contacts.merge.workspace
audience: internal
sort_order: 125
version: 3
is_published: true
---
# Mesclar registros duplicados
**Para que serve:** Unir dois registros duplicados de Contatos, Empresas, Leads ou Negócios em um só, mantendo todo o histórico.
**Quem pode fazer:** Administrador ativo do workspace ou membro ativo com a permissão "Mesclar" do cadastro (Configurações › Permissões). Uma negativa de acesso prevalece sobre concessões.
**Onde fica:** Na ficha do registro (Contato, Empresa, Lead ou Negócio), botão **Mesclar** no topo.
**Antes de começar:** Confira qual registro deve ficar como principal: ele mantém o endereço da ficha e o histórico.
## Passo a passo
1. Abra a ficha do registro e clique em **Mesclar**.
2. Escolha o outro registro na lista de sugestões ("Provável duplicado") ou busque por nome, e-mail, telefone, domínio ou CNPJ.
3. Se quiser, clique em **Inverter principal**.
4. Para cada campo diferente, marque qual valor deve ficar.
5. Confira quantos vínculos serão movidos e clique em **Mesclar**.
## Resultado esperado
Atividades, e-mails, negócios, contatos, arquivos e demais vínculos do outro registro passam para o principal. O outro registro fica arquivado como mesclado e some das listagens.
## Regras e limites
- Só registros do mesmo cadastro e do mesmo workspace.
- Registro de teste ("Ver como") não pode ser mesclado com registro real.
- Negócios: não é possível mesclar ganho com perdido, nem negócio com contrato em assinatura ou assinado.
- Vínculos repetidos (ex.: o mesmo contato no mesmo negócio) viram um só.
- **Desfazer mesclagem** fica disponível por 30 dias na ficha do principal, para quem mesclou ou administrador.
## Erros comuns
"Sem permissão para mesclar.": peça a permissão "Mesclar" do cadastro ao administrador.
"Registro não encontrado ou já mesclado.": o outro registro já foi mesclado ou excluído.
## Relacionados
[Permissões](/ajuda/crm/permissoes)

A mesclagem e o desfazer só funcionam no workspace ativo. Ter acesso a outro workspace não permite mesclar seus registros enquanto você estiver operando no workspace atual.

## Registros com muitos vínculos
Quando o outro registro tem milhares de vínculos (por exemplo, muitas atividades), a mesclagem move tudo em etapas e mostra o andamento ("Movendo vínculos em etapas: N de M"). Mantenha a janela aberta até terminar; se algo der errado no meio, tudo o que foi movido volta para o registro original. Para ir mais rápido, deixe como principal o registro com mais vínculos (a janela avisa quando inverter é melhor).
