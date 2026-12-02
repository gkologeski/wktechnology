---
module_key: ats
slug: revisar-flags-de-risco
title: Revisar flags de risco
summary: Encontrar duplicatas, CVs suspeitos e sinais de fraude.
article_type: howto
route_pattern: /fraud-flags
min_permission:
audience: internal
sort_order: 13
version: 3
is_published: true
---
# Revisar flags de risco
**Para que serve:** Evitar cadastros duplicados ou suspeitos.
**Quem pode fazer:** Membros ativos com o TechHire licenciado e permissão de visualizar `techhire.fraud_flags` no escopo próprio, equipe ou workspace. O candidato associado também precisa estar visível. Resolver exige permissão de alterar a flag no escopo do registro. Rodar o scan exige as permissões de workspace descritas abaixo.
**Onde fica:** Menu > TechHire > Inteligência (IA) > Flags de risco (`/fraud-flags`).
**Antes de começar:** Confira o workspace ativo e seu acesso aos candidatos que serão revisados.

## Passo a passo
1. Revise as flags disponíveis nas colunas "Candidato", "Tipo", "Severidade" e "Status".
2. Se precisar recalcular os alertas e tiver autorização, clique em "Rodar scan agora".
3. Confira os resultados. Depois de tratar uma flag, clique em "Marcar resolvido", quando a ação estiver disponível para você.
![Tela: flags de risco](/help-media/ats/revisar-flags-de-risco.webp)

## Resultado esperado
O scan recalcula os alertas automáticos dos candidatos analisados. Ao marcar uma flag como resolvida, seu status passa de "Aberto" para "Resolvido".

## Regras e limites
- O scan exige, em conjunto, `techhire.fraud_flags.view.workspace`, `techhire.fraud_flags.create.workspace`, `techhire.fraud_flags.delete.workspace` e `techhire.candidates.view.workspace`. Ter acesso à lista não libera o scan.
- O scan analisa até 2.000 candidatos visíveis do workspace ativo e substitui somente os alertas automáticos desses candidatos. Flags manuais e flags de candidatos fora dessa análise são preservadas.
- A lista mostra até 500 flags dentro do seu escopo e do seu acesso aos candidatos. Permissão para visualizar não libera a resolução.
- Membros inativos e permissões negadas não autorizam a operação. No modo somente leitura, não é possível rodar o scan nem resolver flags.
- Uma flag é um alerta, não uma conclusão.

## Erros comuns
- "Sem flags. Rode um scan.": não há flags disponíveis no seu escopo. Rode o scan somente se tiver autorização para essa ação.
- Se uma ação não estiver disponível, confira suas permissões com uma pessoa autorizada. Para o scan, são necessárias todas as permissões de workspace listadas acima.
- "Alerta indisponível ou sem permissão para resolver.": atualize a lista e confira seu acesso à flag e ao candidato.

## Relacionados
- [Gerenciar candidatos](/ajuda/ats/gerenciar-candidatos)
