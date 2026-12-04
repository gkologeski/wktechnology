---
module_key: crm
slug: criar-gerenciar-campanhas-de-prospeccao
title: Criar e gerenciar campanhas de ligação
summary: Crie uma campanha de ligação e controle sua execução pela lista.
article_type: howto
route_pattern: /campaigns/calls
min_permission: techsales.marketing.campaigns.view.workspace
audience: internal
sort_order: 401
version: 7
is_published: true
---

# Criar e gerenciar campanhas de ligação

**Para que serve:** Criar campanhas de discagem automática e acessar sua configuração.
**Quem pode fazer:** Ver exige `techsales.marketing.campaigns.view`; o botão "Nova campanha" só fica ativo com `techsales.marketing.campaigns.create`; iniciar, pausar e remover seguem update e delete da mesma permissão.
**Onde fica:** Menu > TechSales > Captar > Campanhas de Ligação (`/campaigns/calls`). O endereço antigo `/prospecting/campaigns` abre esta mesma tela. O botão "Roteiros de ligação", no topo, abre os roteiros.
**Antes de começar:** Defina o nome. Configure público e roteiros antes de iniciar.

## Passo a passo

1. Clique em "Nova campanha".
2. Preencha "Nome".
3. Clique em "Criar".
4. Clique no nome da campanha para configurar.
5. Use o botão de reprodução para iniciar (status running).
6. Use o botão de pausa para pausar (status paused).
7. Para remover, clique na lixeira e confirme "Remover?".
   ![Tela: lista de campanhas com status e ícones de reprodução, pausa e exclusão](/help-media/crm/criar-gerenciar-campanhas-de-prospeccao.webp)

## Resultado esperado

"Campanha criada" confirma. A tela abre os detalhes da campanha.

## Regras e limites

O nome é obrigatório. A campanha nasce com 3 tentativas, intervalo de 240 minutos e janela de segunda a sexta, 09:00–18:00 (America/Sao_Paulo), sem leads e sem roteiros. A campanha liga só para celulares (mesma regra do WhatsApp): telefone fixo fica fora do público e aparece na contagem "telefone inválido".

## Erros comuns

"Nenhuma campanha ainda." indica lista vazia. Se "Criar" não fizer nada, confira o "Nome".

## Relacionados

- [Configurar público e roteiros de uma campanha](/ajuda/crm/configurar-campanha-de-prospeccao)
- [Criar e editar roteiros de ligação](/ajuda/crm/criar-editar-roteiros-de-ligacao)

## Chamadas recentes

Cada chamada mostra a situação da ligação e o **Resultado do atendimento**: **Conversa humana**, **Triagem automática**, **Caixa postal**, **URA**, **Sem confirmação de pessoa** ou **Falha técnica**. O motivo de término aparece em português (ex.: "Cliente desligou").

- Mostra só as ligações já discadas, das mais recentes para as mais antigas. Contatos que ainda esperam a vez (inclusive novas tentativas) ficam fora dessa lista.
- Abra uma chamada para consultar o motivo de término, ver resumo e transcrição e ouvir a gravação, quando disponíveis.
- **Concluída** (`completed`) informa que a chamada terminou; não comprova que uma pessoa atendeu, ouviu a oferta ou demonstrou interesse. Confira o motivo, o áudio e a transcrição em conjunto.
- O resultado separa atendimento humano de sistemas automáticos. **Sem confirmação de pessoa** indica evidência insuficiente; não presuma conversa humana pelo tempo da ligação. Chamadas sem confirmação de pessoa não contam como atendimento humano ou sucesso comercial. O histórico não é reclassificado automaticamente. Mesmo uma conversa humana pode terminar sem atingir o objetivo do roteiro.
- Na triagem automática, o agente identifica-se como assistente virtual, informa nome e motivo verdadeiro quando solicitado e espera o encaminhamento. Não apresenta a oferta comercial até uma pessoa atender. Caixa postal confirmada encerra sem recado, e recusa explícita encerra sem insistência.
- O limite de 60 segundos de inatividade pode encerrar uma espera sem atendimento. Ele não é um prazo total de triagem nem uma garantia de atendimento humano.
