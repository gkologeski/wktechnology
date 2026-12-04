---
module_key: crm
slug: consultar-o-agente-de-voz
title: Consultar o agente de voz
summary: Revise a voz padrão e o comportamento em triagem automática e caixa postal.
article_type: howto
route_pattern: /settings/voice-agent
min_permission:
audience: internal
sort_order: 174
version: 4
is_published: true
---

# Consultar o agente de voz

**Para que serve:** Consultar a conexão e os padrões do agente usado nas ligações e entender como ele aguarda o atendimento humano.

**Quem pode fazer:** Membro ativo do workspace, com as permissões efetivas da tela e da ação. O gate de rota referencia `techsales.prospecting_voice`.

**Onde fica:** Configurações ou navegação do workspace > `/settings/voice-agent`.

**Antes de começar:** Confirme o workspace e o contexto corretos. Tenha autorização para a operação, e não apenas para consultar a tela.

## Passo a passo

1. Abra `/settings/voice-agent`.
2. Revise o número Vapi, a voz, o idioma e a mensagem de abertura padrão.
3. Use **Testar** para ouvir a voz. Esse teste reproduz a mensagem; não testa a triagem do telefone.
4. Antes de ampliar a campanha, faça ligações de teste autorizadas com atendimento humano, triagem automática de iPhone/Android e caixa postal. Confira o resultado em **Chamadas recentes** da campanha.

## Resultado esperado

A tela apresenta o resultado da consulta ou da ação descrita. Confira a confirmação e o estado exibidos; uma configuração gravada não prova execução no provedor externo.

## Regras e limites

Recurso techsales.prospecting_voice; é recurso de prospecção do TechSales, não provedor global de IA.

O agente escuta antes de iniciar a abertura. Um cumprimento natural, como "Alô?" ou "Oi", sem sinais de triagem, menu ou gravação, inicia o atendimento com a abertura configurada uma única vez. Na conversa, o agente responde às perguntas da pessoa e retoma o diálogo quando ela volta de uma pausa, sem repetir a abertura.

Se uma triagem automática pedir nome e motivo da ligação, ele informa o nome configurado, identifica-se como assistente virtual da WK Technology e dá o motivo verdadeiro em uma frase curta. Aguarda o encaminhamento sem apresentar a oferta comercial à triagem. A espera em silêncio fica restrita à triagem, transferência, pausa pedida pela pessoa e ausência de nova fala.

Caixa postal confirmada encerra sem recado; recusa explícita encerra sem insistência. Um menu telefônico não é atendimento humano. Um "Alô" dentro de uma gravação que pede para deixar recado continua sendo caixa postal. Trechos de encaminhamento ambíguos ou incompletos exigem continuar ouvindo, sem presumir caixa postal ou pessoa. Responder a um cumprimento não comprova, por si só, uma conversa humana para as métricas.

Quando a pessoa se despede ou confirma que pode encerrar, o agente finaliza a ligação. Uma pergunta como "Mais alguma coisa?" pede uma resposta; um pedido de espera mantém a ligação aberta dentro dos limites configurados.

O limite de silêncio é de 60 segundos de inatividade, inclusive durante o encaminhamento. Ele não é uma duração total garantida para a triagem. A duração máxima da ligação continua sendo um limite separado. Não há pergunta automática aos 10 segundos. Esse comportamento não garante que o aparelho encaminhe a chamada nem que a pessoa atenda.

Em **Chamadas recentes**, confronte o motivo de término, a transcrição e a gravação disponíveis. **Concluída** (`completed`) não prova atendimento humano nem sucesso comercial.

## Erros comuns

- Se houver acesso negado, confira membership ativo, workspace e permissões da ação; não tente contornar por URL direta.
- Se o link ou registro estiver indisponível, retorne à origem para verificar o contexto; não altere tokens para procurar outros registros.
- Em falha de gravação ou integração, verifique a mensagem antes de repetir. Não compartilhe senha, token ou dados pessoais em chamados.
- Se a triagem não encaminhar, confira o áudio e a transcrição antes de ajustar o roteiro. Não confunda silêncio ou o fim da chamada com atendimento humano.
- Se a chamada chegar diretamente ao iPhone, confira a configuração e se o remetente está salvo ou conhecido. A opção "Perguntar Motivo da Ligação" é destinada a números desconhecidos; atender uma chamada conhecida não valida essa triagem. Consulte a [orientação da Apple](https://support.apple.com/pt-br/111106).

## Relacionados

- [Criar e editar roteiros de ligação](/ajuda/crm/criar-editar-roteiros-de-ligacao)
- [Configurar uma campanha de ligação](/ajuda/crm/configurar-campanha-de-prospeccao)

![Tela: capturar /settings/voice-agent com dados fictícios, ocultando tokens, segredos e dados pessoais](/help-media/crm/consultar-o-agente-de-voz.webp)
