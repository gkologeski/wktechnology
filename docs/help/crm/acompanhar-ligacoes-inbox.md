---
module_key: crm
slug: acompanhar-ligacoes-inbox
title: Acompanhar ligações pela Inbox
summary: Ver as ligações das campanhas com duração, resumo, áudio, transcrição e reunião marcada.
article_type: howto
route_pattern: /inbox/ligacoes
min_permission:
audience: internal
sort_order: 305
version: 3
is_published: true
---

# Acompanhar ligações pela Inbox

**Para que serve:** Ver todas as ligações das campanhas em uma lista própria, como no WhatsApp e no E-mail.
**Quem pode fazer:** Quem já vê a Inbox unificada; cada pessoa vê somente as ligações das conversas a que tem acesso.
**Onde fica:** Menu > TechSales > Inbox unificada > Ligações (`/inbox/ligacoes`).
**Antes de começar:** Tenha uma campanha de ligações em andamento.

## Passo a passo

1. Abra "Ligações" no menu da Inbox.
2. Busque pelo nome ou telefone, se necessário.
3. Selecione a ligação para ver duração, resumo, áudio, transcrição e reunião marcada, quando disponíveis.
4. Use "Abrir no canal" para continuar a conversa pelo WhatsApp.
5. Para investigar o encerramento, abra **Chamadas recentes** da campanha e confira o motivo de término junto da transcrição e da gravação.

## Resultado esperado

A ligação aparece na lista com os detalhes recebidos do provedor. A ausência de resumo, transcrição ou gravação não comprova atendimento nem ausência de atendimento.

## Regras e limites

- A tela é somente leitura: ligações não têm resposta direta.
- Ligações seguem as mesmas permissões da Inbox unificada.
- **Concluída** (`completed`) significa que a chamada terminou; não comprova atendimento humano nem sucesso comercial. Consulte o motivo de término em **Chamadas recentes** da campanha.
- Na triagem automática, a assistente informa nome e motivo verdadeiro quando solicitados, identifica-se como assistente virtual e aguarda o encaminhamento. A oferta comercial só começa com atendimento humano. Caixa postal confirmada encerra sem recado; recusa explícita encerra sem insistência.
- A espera pode terminar por 60 segundos de inatividade ou pelo limite de duração da ligação. Não há garantia de encaminhamento pela triagem ou de atendimento pela pessoa. Confira áudio e transcrição, quando disponíveis, antes de concluir quem atendeu.

## Erros comuns

- **Lista vazia:** ainda não há ligações nas conversas que você pode ver.
- **Só aparece "Concluída":** investigue o conteúdo da ligação e o motivo em **Chamadas recentes**; o selo não distingue pessoa de atendimento automático.

## Relacionados

- [Atender pela Inbox unificada](atender-inbox-unificada)
- [Criar e gerenciar campanhas de ligação](/ajuda/crm/criar-gerenciar-campanhas-de-prospeccao)

## Ouvir a gravação

- O áudio carrega dentro do cartão da ligação. As gravações ficam guardadas com segurança no provedor de voz; o TechERP busca um link temporário toda vez que você abre a conversa.
- Só toca a gravação quem tem acesso àquela ligação.
- Se aparecer "Gravação indisponível no momento", clique em **Tentar de novo**.
