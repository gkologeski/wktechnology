# CELULAR-5000: operação controlada no TechSales
A rotina é uma ação operacional manual, dentro do fluxo de Contatos; não cria agenda,
gatilho de prospecção, campanhas ou mudanças no enriquecimento geral. Sem configuração,
nenhuma chamada paga é liberada.

## Antes da publicação
- Validar a migration 0489 num clone isolado, comparar a numeração com a main
  atual e confirmar os checks de permissões, build e CI.
- Confirmar que nenhuma automação ativa de contatos responde ao preenchimento do
  celular com comunicação externa indesejada. Esta operação não envia mensagens.
- Conferir licença, saldo e acesso da conexão Apollo existente do TechERP
  (a mesma do enriquecimento normal) a People Enrichment e Poll Webhook Result.
  O piloto usa a camada de transporte compartilhada: gateway Lovable quando
  configurado, API direta caso contrário. Não chama o enriquecimento genérico,
  o webhook legado, a cascata de terceiros ou a gravação de telefone principal.
  Antes de armar, verificar as duas rotas para a conexão efetiva, sem assumir
  que a permissão para o enriquecimento normal inclui o endpoint de recuperação.
- O responsável precisa confirmar o preço padrão aplicável: no máximo 9 créditos
  por tentativa, sem waterfall ou validação extra, e polling sem créditos. Se não
  for possível confirmar, não habilitar. Referências: [People Enrichment](https://docs.apollo.io/reference/people-enrichment)
  e [Poll Webhook Result](https://docs.apollo.io/reference/poll-webhook-result).
- Configuração privada do servidor: `APOLLO_MOBILE_5000_WORKSPACE_ID` para o workspace
  autorizado. Só com aprovação do piloto e após validar a conexão e o preço,
  configurar `APOLLO_MOBILE_5000_VERIFIED_CONNECTION=techerp` e
  `APOLLO_MOBILE_5000_VERIFIED_UNIT_MAX=9`. A conexão já configurada fornece
  `APOLLO_API_KEY`; não é preciso pedir ou copiar essa chave. Troca da conta,
  credencial ou gateway exige desarmar e revalidar. A chave direta antiga não é
  lida por este fluxo.

## Teste isolado, sem liberar lote

- Usar somente com aprovação explícita de uma única consulta e ciência de que o
  preço desse teste não está pré-validado. Não usar sob um teto rígido cujo
  cumprimento não possa ser garantido antes da chamada.
- Configuração privada `APOLLO_MOBILE_5000_SINGLE_TEST=<actor-uuid>:<contact-uuid>`
  vincula o teste ao único operador e contato selecionados no workspace já
  autorizado. Não registrar esses identificadores em commits. Enquanto essa
  configuração existir, nunca liberar o lote mesmo que os marcadores de tarifa
  estejam presentes. Não trocar o contato configurado nem reutilizar reserva.
- A reserva atômica existente bloqueia duplicatas por contato e identidade,
  inclusive entre sessões e após timeout. Não remover ou girar a credencial
  existente. Após a tentativa, conferir gasto real, recuperar resultado se
  pendente e desarmar; nenhuma expansão está aprovada automaticamente.

## Rodar após aprovação
1. Abrir Contatos > Celulares via Apollo e gerar a prévia sem chamadas ao Apollo.
2. Conferir critérios e saldo. Os candidatos dependem do porte registrado na
   empresa vinculada; porte sem piso comprovado, cargo ambíguo e identidade
   insuficiente não contam como elegíveis.
3. Aprovar explicitamente um lote piloto antes de liberar a base. Revisar
   amostra da correspondência e o uso real no Apollo, fora do total reservado.
4. Só então prosseguir dentro do orçamento. Uma sessão pode pausar entre tentativas;
   ao voltar, gerar a prévia de novo. Recuperar pendências não reenvia chamadas pagas.
5. Conferir o total atualizado, pendências, falhas e o gasto real no Apollo.
   Reservas com estado incerto não são reusadas nem reenviadas.
6. Para pausar o piloto, remover a confirmação da conexão ou do custo. Não
   remover a credencial compartilhada para pausar o piloto: ela serve às outras
   rotinas do TechERP. Não apagar a tabela para recuperar saldo. A trava de dez
   consultas é para o piloto inteiro e não reinicia com o ciclo da Apollo.
