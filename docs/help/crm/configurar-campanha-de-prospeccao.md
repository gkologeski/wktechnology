---
module_key: crm
slug: configurar-campanha-de-prospeccao
title: Configurar uma campanha de ligação em 5 passos
summary: Público, roteiros, agenda, pós-ligação e revisão antes de iniciar a campanha.
article_type: howto
route_pattern: /campaigns/calls/$id
min_permission: techsales.marketing.campaigns.view.workspace
audience: internal
sort_order: 402
version: 12
is_published: true
---

# Configurar uma campanha de ligação em 5 passos

**Para que serve:** Definir quem recebe ligações, quais roteiros a IA usa, quando ligar e o que acontece depois.
**Quem pode fazer:** Usuários com acesso às campanhas (`techsales.marketing.campaigns`). Iniciar e pausar exige `techsales.marketing.campaigns.manage` e `techsales.prospecting_voice.create`.
**Onde fica:** Menu > TechSales > Captar > Campanhas de Ligação > Campanha (`/campaigns/calls/$id`). Links antigos de `/prospecting/campaigns/$id` abrem esta mesma tela.
**Antes de começar:** Crie a campanha e os roteiros de ligação.

## Passo a passo

1. **Público:** revise o "Nome" e escolha o público no mesmo quadro das Campanhas de WhatsApp: "Fila de prospecção" (filas de Leads ou de Contatos), "Criar público" (base Leads ou Contatos, segmentos salvos e grupos de condições) ou "Lista manual" (escolha a base e cole um telefone de Lead ou Contato já cadastrado por linha). Para Contatos, a ligação usa o celular e, sem ele, o telefone; o registro da ligação aparece na ficha do Contato. Marque "Não ligar para quem já é cliente" e "Não ligar para quem está em negociação aberta" conforme o caso e ajuste a regra de contato recente: escolha "Desconsiderar ligações realizadas de outra campanha" ou "Desconsiderar ligações e mensagens de WhatsApp realizadas de outra campanha" e informe "em até X dias" (padrão 7; 0 desliga).
2. **Roteiros:** escolha o "Modo de atribuição" e as variantes. No modo por peso, os pesos precisam somar 100%.
3. **Agenda:** máximo de tentativas, intervalo, janela de horário e dias da semana.
4. **Pós-ligação (opcional):** WhatsApp automático depois da ligação.
5. **Revisar e iniciar:** confira a lista. Cada item pendente mostra o motivo e o botão "Corrigir".
6. Use "Salvar rascunho" a qualquer momento. "Iniciar" só libera com a lista completa; depois vira "Pausar" e, pausada, "Retomar".

A contagem abaixo do quadro mostra quantos Leads ou Contatos entram e por que os outros ficaram de fora; marque um retirado para incluí-lo mesmo assim. Campanhas antigas mostram o montador anterior até você clicar em "Usar o novo quadro".

## Resultado esperado

Ao iniciar, entram na fila só os leads que passam nas regras. Quem foi retirado aparece na "Auditoria de enfileiramento" com o motivo.

## Regras e limites

A regra de contato recente só olha outras campanhas e apenas o que você pode ver. Ligações contam pela data da tentativa; WhatsApp conta envios concluídos de campanhas para o mesmo telefone. Salvar não dispara ligações.

### Triagem automática antes do atendimento

O agente escuta primeiro. Na triagem de iPhone/Android, responde a pedidos de nome e motivo com o nome configurado, a identificação de assistente virtual da WK Technology e o motivo verdadeiro, sem apresentar a oferta comercial. Espera o encaminhamento e só inicia o roteiro com atendimento humano. Caixa postal confirmada encerra sem recado; recusa explícita encerra sem insistência.

O limite de silêncio é de 60 segundos de inatividade, sem pergunta automática aos 10 segundos. Não é um prazo total para a triagem e não garante que a pessoa atenda. A duração máxima da ligação continua valendo separadamente.

Antes de iniciar em escala, faça testes autorizados de atendimento humano, triagem automática e caixa postal. Para testar a caixa postal, deixe o telefone tocar até ela atender naturalmente; recusar manualmente pode produzir outro áudio. Confira motivo de término, transcrição e gravação em **Chamadas recentes**. **Concluída** (`completed`) não comprova atendimento humano nem sucesso do roteiro.

## Erros comuns

"Iniciar" desligado: veja o motivo na barra inferior ou no passo 5.

## Relacionados

- [Criar e gerenciar campanhas de prospecção](/ajuda/crm/criar-gerenciar-campanhas-de-prospeccao)
- [Criar e editar roteiros de ligação](/ajuda/crm/criar-editar-roteiros-de-ligacao)

## Controles na lista de campanhas

Em **Campanhas de Ligação**, cada campanha mostra quantas ligações foram realizadas, quantas ficaram sem sucesso, quantas estão pendentes e quando a campanha começou. Os botões são:

- **Editar**: abre os 5 passos. Só funciona em campanhas em rascunho ou pausadas.
- **Duplicar**: cria uma cópia em rascunho com público, roteiros, agenda e pós-ligação, sem as ligações já feitas.
- **Iniciar / Retomar / Pausar**: controla a discagem.
- **Encerrar** (X): finaliza a campanha como **Cancelada**; as ligações que ainda estavam na fila não são feitas. Uma campanha cancelada não pode ser editada nem retomada, mas pode ser duplicada ou excluída.
- **Excluir**: só fora de "Em andamento". As ligações já feitas continuam registradas nas fichas.

### Ritmo

Com a campanha em andamento, a lista e o topo da ficha mostram uma **estimativa** da próxima ligação e do término, calculada pelas ligações na fila, pela janela de horário e pelos dias de discagem (o discador faz até 10 ligações a cada 2 minutos). Pausada, a campanha mostra "Pausada — sem previsão".

### Modelo aprovado no pós-ligação

No passo **Pós-ligação**, ao escolher o remetente do WhatsApp, a lista **Modelo aprovado** carrega sozinha os modelos aprovados pela Meta desse remetente. Se você trocar de remetente e o modelo salvo não existir nele, escolha um modelo novo.

## Distribuição das reuniões

No passo **4. Pós-ligação**, a seção **Distribuição das reuniões** define na agenda de quem a reunião é marcada, com as mesmas opções da campanha de WhatsApp:

- **Responsável do Lead/Contato:** usa a agenda do responsável. Se ele não tiver agenda conectada, os horários seguem pelo WhatsApp.
- **Membro específico:** todas as reuniões vão para a pessoa escolhida.
- **Dividir entre membros da equipe:** rodízio igual entre os membros marcados (mínimo 2).
- **Sem agendamento na ligação:** a assistente só combina de enviar os horários pelo WhatsApp (padrão).

Só aparecem para escolha membros ativos com agenda Google conectada; os demais são listados como "Sem agenda conectada". Com distribuição ligada, escolha a duração, quantos dias à frente oferecer e o modelo aprovado do WhatsApp que levará o link. O botão **Iniciar** só libera quando essa seção estiver completa.

## Agendar durante a ligação

Para a assistente marcar a reunião na própria ligação, abra **Roteiros** e ligue **Agendar durante a ligação** no roteiro usado pela campanha (vem desligado). Com isso:

1. Quando o cliente aceita conversar, a assistente consulta a agenda real do especialista definido na distribuição e fala até 3 horários livres (segunda a sexta, 9h–12h e 13h30–18h, com pelo menos 2 horas de antecedência).
2. O cliente escolhe; a assistente repete a data e a hora e marca só depois da confirmação. Cada ligação marca no máximo uma reunião, e a agenda é conferida de novo antes de marcar.
3. A reunião entra na agenda Google do especialista com link de vídeo e aparece na ficha do Lead/Contato.
4. Ao terminar a ligação, o cliente recebe o link pelo WhatsApp com o modelo aprovado escolhido ({{1}} nome, {{2}} data e hora, {{3}} link).
   Se a agenda não responder, a assistente diz que vai mandar os horários pelo WhatsApp. Em **Chamadas recentes**, a ligação mostra "Reunião dd/mm hh:mm" ou "Reunião não marcada".

## Ligação na Inbox

Ao terminar, cada ligação aparece como cartão **Ligação** na conversa do Lead/Contato na Inbox do WhatsApp (a mesma conversa quando o número é o mesmo): situação, duração, roteiro, reunião marcada (se houve), resumo, áudio da gravação e **Ver transcrição completa**. A conversa segue as regras da Inbox: só quem tem acesso à conversa vê. O resumo também passa a aparecer no evento **Ligação** da ficha.

Os detalhes dependem do material recebido do provedor. Use o resumo, a transcrição e o áudio disponíveis para distinguir triagem, caixa postal e conversa humana; o status sozinho não faz essa confirmação. Consulte o motivo de término em **Chamadas recentes** da campanha.
