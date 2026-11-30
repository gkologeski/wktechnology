---
module_key: crm
slug: enriquecer-cadastros
title: Enriquecer contatos, leads e empresas
summary: Completar dados de cadastros com Apollo, Lusha e consulta de CNPJ.
article_type: howto
route_pattern: /settings/enrichment
min_permission: techsales.prospecting_enrichment.view.own
audience: internal
sort_order: 161
version: 13
is_published: true
---

# Enriquecer contatos, leads e empresas

**Para que serve:** Preencher e-mail, telefone, nome, cargo, empresa e LinkedIn com dados de provedores externos.
**Quem pode fazer:** Executar exige `techsales.prospecting_enrichment.manage.own/team/workspace`. Consultar o histórico exige `.view`. Em lote, cada registro também precisa poder ser alterado (ou visto, na simulação).
**Onde fica:** Listas de Contatos (`/contacts`) e Leads (`/leads`) > selecione registros > "Enriquecer". Ficha da empresa (`/companies/$id`) > "Enriquecer via CNPJ". Ficha do Lead, ao trocar o LinkedIn.
**Antes de começar:** Conecte Apollo ou Lusha nas integrações. Para empresas, cadastre o CNPJ.

## Passo a passo

1. Na lista de Contatos ou Leads, selecione os registros e clique em "Enriquecer".
2. Em "Provedores (na ordem)", escolha Apollo, Lusha ou os dois.
3. Em "Modo", escolha "Preencher apenas vazios" ou "Sobrescrever existentes".
4. Em "Execução", escolha "Aplicar mudanças" ou "Simular (sem consumir crédito)".
5. Confirme e acompanhe o resumo: atualizados, sem mudanças, falhas e créditos.
6. Para empresa, abra a ficha e clique em "Enriquecer via CNPJ".
7. No Lead, salve uma nova URL de LinkedIn. O sistema reenriquece sozinho.
   ![Tela: janela Enriquecer na lista de leads](/help-media/crm/enriquecer-cadastros.webp)

## Resultado esperado

Os campos são preenchidos conforme o modo escolhido e os contatos localizados recebem a data de enriquecimento (**Enriquecido em**), que também fica disponível nos **Filtros avançados** de Contatos. Telefones pedidos ao Apollo podem chegar alguns minutos depois.

## Regras e limites

- As seleções são divididas em lotes sequenciais de até 20 registros por chamada; 100 contatos geram 5 lotes. O progresso avança a cada lote concluído. Se uma chamada falhar, os resultados dos lotes anteriores permanecem salvos; confira o histórico antes de repetir para evitar consultas e créditos duplicados. Lotes menores reduzem o risco de interrupção, mas não garantem um prazo fixo nem eliminam falhas de rede.
- Campos de Lead: e-mail, telefone, nome, sobrenome, empresa, cargo e LinkedIn. Contato: os mesmos, sem empresa.
- Os provedores rodam em cascata, na ordem escolhida.
- Quando o contato não tem empresa textual preenchida, o enriquecimento usa a **Razão social** (ou o **Nome**) da empresa vinculada no CRM. O Apollo também recebe seu domínio, quando disponível. A empresa precisa estar visível para o usuário e pertencer ao mesmo workspace; os dados do cadastro não são substituídos por essa consulta.
- E-mail e LinkedIn continuam sendo identificadores preferenciais. Sem esses dados nem nome e empresa utilizáveis, o provedor não é consultado; usar a empresa vinculada melhora a busca, mas não garante que a pessoa exista na base externa.
- Foto colocada manualmente nunca é trocada.
- Conta-se um crédito por retorno encontrado de cada provedor, mesmo sem mudança de campo.
- Contatos localizados pelo provedor atualizam a data **Enriquecido em** mesmo quando nenhum campo vazio precisava ser alterado; na simulação (**Simular**), a data não é gravada.
- A simulação não grava mudanças nem créditos, mas ainda consulta os provedores.
- CNPJ: usa BrasilAPI e, se falhar, ReceitaWS. Aceita 14 dígitos válidos ou 13 dígitos com zero à esquerda omitido quando o preenchimento com `0` forma um CNPJ válido (corrigindo o CNPJ armazenado para 14 dígitos), preenche **Razão social** e **Nome fantasia** separadamente (além de setor, porte, telefone, endereço, cidade, estado, CEP e domínio) e nunca sobrescreve o campo **Nome**. Na ficha da empresa, quando já existir valor diferente, o sistema pede confirmação antes de substituir.

## Erros comuns

- "Apollo não conectado: configure APOLLO_API_KEY em Integrações.": conecte o Apollo.
- "Lusha não conectado: configure LUSHA_API_KEY em Integrações.": conecte o Lusha.
- "Créditos do Apollo.io esgotados. Atualize o plano para voltar a enriquecer.": renove os créditos.
- "Cadastre o CNPJ antes de enriquecer.": informe o CNPJ.
- "CNPJ inválido. Confira os dígitos informados.": verifique os dígitos verificadores do CNPJ.
- "CNPJ não encontrado nas bases públicas.": confirmado quando BrasilAPI e ReceitaWS informam que o CNPJ não existe; confira o número.
- "O serviço público de consulta de CNPJ (BrasilAPI/ReceitaWS) atingiu o limite temporário de requisições. Tente novamente em instantes.": limite temporário das APIs públicas; aguarde alguns instantes e tente de novo.
- "O serviço público de consulta de CNPJ (BrasilAPI/ReceitaWS) está temporariamente instável. Tente novamente em instantes.": indisponibilidade temporária das APIs públicas; tente novamente em instantes.

## Relacionados

- [Visão geral do TechSales](/ajuda/crm)
