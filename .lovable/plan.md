# Filtros avançados em Contatos

**Porte M · estimativa 90–120 min** (sem publicação automática)

## O que o usuário verá
- Botão **Filtros avançados** na barra da lista de Contatos, com contador de filtros ativos.
- Ao clicar, abre um painel lateral **Todos os filtros** (como no HubSpot), com o mesmo editor de grupos usado em Campanhas › WhatsApp › Público:
  - escolher a **entidade** (Contato, Empresa, Lead, Negócio associados) e o **campo** (nativos + propriedades personalizadas permitidas);
  - operadores por tipo: é igual, diferente, contém, não contém, está vazio, **não está vazio**, maior/menor, entre datas;
  - filtros dentro do grupo ligados por E/OU; grupos ligados por E/OU; duplicar e remover filtro/grupo.
- Botões **Aplicar** e **Limpar tudo**; os filtros da barra lateral atual (etapa, responsável, empresa, data) continuam funcionando e somam-se (E) aos avançados.
- Exemplo pedido: Contato › WhatsApp › não está vazio.
- Estados: carregando campos, erro com "Tentar novamente", nenhum resultado, filtro incompleto desabilita Aplicar.

## Onde o filtro vale
Lista paginada, contagem total, "Iniciar fila", seleção global em massa e exportação usam exatamente o mesmo filtro.

## Detalhes técnicos
- Reutilizar `AudienceGroupsEditor` e os catálogos de `src/lib/whatsapp/campaign-audience.ts` (lista branca, `FILTER_FIELDS`, `OPS_BY_KIND`, campos personalizados `cf:`), sem copiar o componente. Base fixa `contacts`.
- Nova server function fina `resolveContactAdvancedFilterIds` (createServerFn + auth): valida grupos com `normalizeAudienceGroups`/`isAllowedFilter`, compila com `compileAudienceGroups` e chama `wa_campaign_audience_ids` (SECURITY INVOKER, RLS do usuário, workspace ativo, membership ativo). Retorna IDs (limite seguro, com aviso quando excedido); a lista aplica `.in("id", ids)` em lotes junto com os filtros existentes.
  - Alternativa a confirmar na implementação: se o número de IDs for grande, aplicar via RPC paginada em vez de `.in`.
- Estado dos filtros na URL (`advanced=` JSON compacto validado por Zod) para manter ao recarregar e compartilhar; persistir junto com as visões salvas quando já suportado.
- Permissão: reutiliza `techsales.contacts.view` (mesmo recurso/ação/escopo: leitura da lista); campos de outras entidades só retornam dados que o RLS já permite; nenhuma coluna fora da lista branca. Contrato em `permission-contracts.json` com os cinco cenários.
- Sem migration (a função do banco já existe).
- Testes: compilação/validação do filtro de contatos (inclui "WhatsApp não está vazio" e campo fora da lista recusado), cenários de permissão (permitido, sem chave, deny, outro workspace, inativo), Playwright desktop/mobile.
- Ajuda: atualizar artigo de Contatos (`docs/help/crm/...`) e bump de `version`.
- Registrar decisão em AGENTS.md: filtros avançados de listas reaproveitam o motor de público das campanhas.

## Optional ideas
- Levar o mesmo botão para Leads, Empresas e Negócios numa segunda entrega.
- Salvar o conjunto de filtros como nova visão (aba), como no HubSpot.
