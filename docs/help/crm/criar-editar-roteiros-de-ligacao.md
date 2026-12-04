---
module_key: crm
slug: criar-editar-roteiros-de-ligacao
title: Criar e editar roteiros de ligação
summary: Configure scripts de voz, teste a abertura e arquive roteiros já usados.
article_type: howto
route_pattern: /campaigns/calls/scripts
min_permission: techsales.prospecting_scripts.view.workspace
audience: internal
sort_order: 409
version: 8
is_published: true
---

# Criar e editar roteiros de ligação

**Para que serve:** Criar roteiros para ligações e preservar o histórico dos usados.
**Quem pode fazer:** Abrir exige `techsales.prospecting_scripts.view.workspace`; criar, editar e excluir exigem create, update e delete de `techsales.prospecting_scripts`. Arquivar e restaurar exigem update.
**Onde fica:** Menu > TechSales > Captar > Campanhas de Ligação > botão "Roteiros de ligação" (`/campaigns/calls/scripts`). Links antigos da Prospecção abrem esta mesma tela.
**Antes de começar:** Prepare objetivo, mensagem inicial e orientações do agente.

## Passo a passo

1. Abra "Roteiros de ligação" e clique em "Novo script".
2. Preencha "Nome" e "Objetivo".
3. Informe "Voz (ElevenLabs voice_id)" ou deixe vazio para a voz padrão.
4. Preencha "Mensagem de abertura" e "Prompt do sistema".
5. Para ouvir a abertura, clique no botão de reprodução ao lado da voz.
6. Salve.
7. Para editar, clique no nome do roteiro.
8. Para retirar um roteiro usado, clique em "Arquivar roteiro".
9. Ative "Mostrar arquivados" e use "Restaurar roteiro" quando precisar.
10. Roteiro sem uso: "Excluir roteiro" e confirme.
    ![Tela: formulário do script e lista com Mostrar arquivados](/help-media/crm/criar-editar-roteiros-de-ligacao.webp)

## Resultado esperado

"Script salvo", "Roteiro arquivado", "Roteiro restaurado" ou "Roteiro excluído".

## Regras e limites

Roteiros em uso são arquivados, não excluídos. Abertura e prompt aceitam variáveis como {{lead.name}} (primeiro nome), {{lead.full_name}} (nome completo) e {{lead.company}}.

## Regras fixas em toda ligação

A IA sempre chama o cliente só pelo primeiro nome e escuta antes de falar. Um cumprimento natural, como "Alô?", "Oi" ou "Bom dia", sem sinais de gravação ou atendimento automático, inicia a abertura configurada uma única vez. Depois disso, a IA responde às perguntas da pessoa, inclusive nome ou confirmação de presença, sem repetir a abertura. Se a pessoa pedir uma pausa, a IA aguarda e retoma quando ela voltar a falar.

Se uma triagem automática de iPhone/Android pedir nome e motivo, a IA informa seu nome configurado, identifica-se como assistente virtual da WK Technology e explica o motivo verdadeiro em uma frase curta. Não finge ser pessoa, não inventa relação anterior e não apresenta a oferta comercial à triagem. Após "aguarde" ou aviso de encaminhamento, permanece ouvindo até a pessoa entrar.

Caixa postal confirmada encerra sem deixar recado. Um menu de URA ("digite 1") não é atendimento humano; o agente encerra sem conversar com o menu. Pedidos de nome e motivo ou avisos de encaminhamento da triagem não são caixa postal. Trechos cortados ou ambíguos de encaminhamento exigem continuar ouvindo; um cumprimento dentro de uma gravação que pede para deixar mensagem continua sendo caixa postal.

Evite instruções de roteiro que mandem ficar em silêncio até a despedida ou proíbam responder após uma confirmação. A espera silenciosa serve à triagem, à transferência, à pausa pedida pela pessoa e à ausência de nova fala; uma pergunta humana pede uma resposta pertinente.

A despedida clara ou a confirmação de encerramento pela pessoa finaliza a ligação. Uma pergunta como "Mais alguma coisa?" não encerra sozinha; o agente deve respondê-la. No pedido de contato por WhatsApp, a frase de reconhecimento é ouvida antes do encerramento, sem prometer um envio que não tenha sido confirmado.

O encerramento por silêncio ocorre após 60 segundos de inatividade; não há pergunta automática aos 10 segundos. Esse limite não fixa a duração total da triagem e não garante encaminhamento ou atendimento. A duração máxima da ligação é um limite separado.

Se a pessoa recusar a conversa ou pedir para não ligar, a IA encerra sem insistência. Se pedir "só 1 minuto" ou "rapidinho", a IA aguarda em silêncio. Se disser que está ocupada ou não pode falar agora, a IA pergunta brevemente se prefere outro horário, sem apresentar a proposta.

Ao final de cada ligação, o resumo e a avaliação são gerados sempre em português do Brasil.

## Erros comuns

- "Defina uma voz e a mensagem de abertura primeiro": preencha os dois campos.
- "Não foi possível carregar os roteiros.": recarregue.
- "Não foi possível concluir a ação.": confira sua permissão.

## Relacionados

- [Configurar público e roteiros de uma campanha](/ajuda/crm/configurar-campanha-de-prospeccao)
- [Criar o fluxo de uma sequência multicanal](/ajuda/crm/criar-fluxo-de-sequencia)
