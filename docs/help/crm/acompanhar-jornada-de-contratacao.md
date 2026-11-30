---
module_key: crm
slug: acompanhar-jornada-de-contratacao
title: Acompanhar a jornada comercial e contratação
summary: Acompanhe documentos, aceite comercial, assinatura, execução e faturamento separadamente na ficha do negócio.
article_type: howto
route_pattern: /deals/$id
min_permission:
audience: internal
sort_order: 1
version: 15
is_published: true
---
# Acompanhar a jornada comercial e contratação
**Para que serve:** Reunir as etapas comerciais e contratuais, com o documento vigente, responsável operacional e próximo passo.
**Quem pode fazer:** Membro ativo com acesso ao negócio. Cada documento e ação exige suas permissões próprias. Preparar uma minuta manualmente exige `techcontracts.contract_drafts.create.workspace`; revisar e enviar exige ser aprovador jurídico configurado e ter a permissão de aprovação. Contratos, assinaturas e serviços mantêm suas alçadas existentes.
**Onde fica:** TechSales > Negócios > ficha do negócio > lateral direita > Contratação > Abrir jornada e documentos (`/deals/$id`).
**Antes de começar:** Vincule cliente, itens de linha e empresa prestadora WK. Confira o catálogo, o modelo jurídico e os aprovadores. Nenhum cargo recebe novas permissões automaticamente.

## Passo a passo
1. Na etapa **Cotação**, prepare e envie os valores pelos controles existentes, escolhendo a **Empresa prestadora (CNPJ WK)** antes do aceite. Depois da concordância do cliente, prepare a proposta.
2. Em **Proposta**, confira ou troque a **Empresa prestadora (CNPJ WK)** enquanto a proposta não estiver selada/enviada e acompanhe o aceite formal. A proposta aceita tem sua versão e decisão preservadas; isso ainda não inicia o serviço.
3. Em **Minuta**, use a abertura pelo workflow ou **Preparar minuta para revisão**. A minuta herda a empresa prestadora da proposta; o Jurídico pode trocá-la enquanto estiver em revisão, usa **Preencher dados da proposta**, resolve as pendências nos cadastros, confere a vigência e aprova o envio. O link público permite que o cliente aceite as cláusulas ou solicite ajustes.
4. Ajustes passam novamente pelo Jurídico. **Preparar nova revisão** exige motivo e revoga o aceite e o link anteriores. Depois de criado o contrato definitivo, mudanças devem ser formalizadas por aditivo.
5. Após o aceite da minuta, o **Financeiro** confere a origem e prepara o contrato. O texto é o da minuta aceita, sem regenerar cláusulas do modelo atual. Valores estruturados, itens, pagamento e vigência são preservados da origem aprovada. Se faltar valor estruturado, regularize a proposta antes de continuar. Criar não envia automaticamente para assinatura.
6. Em **Contrato e assinaturas**, confira aprovações e signatários no próprio painel. Use **Enviar para assinatura por e-mail**, revise os destinatários e confirme. O convite é pessoal e seu resultado aparece por signatário. O reenvio alcança apenas pendentes, com intervalo mínimo de 60 segundos. O documento nativo é preparado e enviado pelos controles de Assinaturas; evidência externa exige o PDF e conferência autorizada. Assinatura parcial, evidência revogada ou conteúdo alterado não contam como assinatura concluída.
7. Confira também **Aceite do contrato e faturamento**. A concordância comercial do cliente pode ser obtida por link ou registrada com comprovação por uma pessoa autorizada. O aceite da versão atual permite liberar faturamento de prestação com as permissões financeiras e os vencimentos conferidos; a assinatura continua pendente.
8. Acompanhe a execução separadamente. Os serviços ficam acessíveis conforme suas permissões, mesmo com assinatura pendente. Sem contrato, use a criação operacional autorizada da jornada, informe motivo e mantenha o financeiro manual. Registre o início real por **Iniciar execução** e a entrega por **Concluir execução**. Serviços contratados preservam seus próprios controles de ativação e liberação da cobrança.
9. Consulte **Documentos** e **Histórico** sem sair do contexto comercial. A timeline permanece no centro da ficha. A jornada abre na lateral, sem ocupar o histórico.

## Resultado esperado
Cotação → proposta aceita → minuta aprovada pelo cliente → contrato e acompanhamento da formalização. A jornada apresenta a execução, o aceite e a assinatura separadamente: um serviço pode estar concluído enquanto falta assinatura. A liberação do faturamento depende de suas próprias regras e permissões.

## Regras e limites
- A etapa atual aparece com o círculo preenchido; a etapa que você está consultando aparece com o círculo vazado e borda mais grossa.
- Quando houver várias origens, selecione a proposta/cotação correspondente. A jornada não mistura documentos de propostas diferentes.
- Documentos restritos não são considerados inexistentes. Falhas de consulta aparecem como erro com opção de tentar novamente.
- Contratos históricos continuam preservados; aceites antigos ausentes não são reconstruídos.
- Revisões de texto são preservadas a partir desta implantação. O histórico existente não é inventado; consulte cada revisão sob demanda.
- No quadro lateral "Contratação", "Cláusulas aprovadas" fica marcado quando o cliente aceitou a minuta ou, se o contrato foi gerado sem minuta, quando o Jurídico aprovou o próprio contrato (aparece "Aprovadas pelo Jurídico no contrato").
- Durante a assinatura pelo ForSign, o item de assinatura mostra um relógio âmbar e "Em assinatura — X de Y assinaram". O visto de assinatura concluída só aparece quando todas as assinaturas da versão atual estiverem concluídas e verificáveis. Aceite comercial e execução concluída não preenchem esse visto.
- Quando uma evidência externa histórica (como PDF final do ForSign) diverge da versão atual apenas por evento operacional anterior à âncora de serviço, um revisor autorizado com `techcontracts.signature_evidence.attest.workspace` pode abrir **Validar evidência histórica** no painel de assinaturas, conferir o PDF original e registrar **atestação histórica** ou **divergência material**. Revisor independente (não signatário) conclui em 1 etapa; quando quem confere é signatário, o sistema exige **aprovação conjunta de 2 pessoas distintas** (1ª aprovação fica pendente até a 2ª conferência por outro signatário ou revisor autorizado, com segregação reduzida registrada na trilha). Qualquer alteração posterior no contrato invalida pedidos pendentes e atestações, e a validação libera apenas o avanço comercial da jornada (não libera TechHire, faturamento nem encerra tarefas financeiras).
- Os serviços e sua execução são apresentados também enquanto a formalização está pendente. Concluir a execução não encerra automaticamente a tarefa de obter a assinatura do cliente.
- **Serviço sem contrato** registra somente a execução da venda correspondente e suas quantidades/datas. Exige criação, leitura e a permissão específica; não transfere condições da venda à prestadora, cria contrato ou gera financeiro. A entrada da jornada permanece de prestação ao cliente; compras independentes usam o fluxo próprio da lista de serviços.
- O aceite do contrato não é a proposta aceita nem o aceite da minuta. Ele registra a concordância sobre a versão do contrato apresentada e permite a liberação comercial de contas a receber, quando autorizada.
- A assinatura posterior não deve gerar novamente títulos já liberados pelo aceite. A liberação não emite nota fiscal nem envia cobrança automaticamente.
- O resumo carrega até 100 documentos por categoria e avisa quando há mais. Use as listagens completas nesse caso.
- O status **Ativo** não comprova assinatura. A liberação usa a evidência válida da versão atual e as regras do contrato.
- Quando uma proposta aceita já está vinculada a um aditivo (sem contrato principal próprio), a jornada reconhece esse aditivo no passo **Contrato e assinaturas** sem duplicar o documento. Novos aditivos, renovações e contratações de fornecedor continuam partindo do contrato principal existente; contratos avulsos ficam no TechContracts.
- Aditivos com evidência própria válida da versão atual avançam para **Serviço**. Se houver contrato principal vinculado, ele precisa estar ativo e pertencer ao mesmo workspace, cliente e entidade WK. Documentos históricos sem esse vínculo não recebem vínculo inventado: a assinatura é verificada no próprio aditivo. Evidência ausente, revogada, alterada ou parcial continua bloqueando o visto. Essa indicação não libera recrutamento, faturamento nem encerra tarefas financeiras automaticamente.
- Em painéis estreitos, abas e etapas se organizam em mais de uma linha; o histórico usa rótulos de status em português.
- O papel Financeiro identifica o responsável operacional; não concede privilégios nem fixa uma pessoa.

## Erros comuns
- **Sem permissão:** solicite a chave da ação e o escopo adequado; não é necessário conceder administração geral.
- **Informações pendentes:** complete o cadastro indicado ou revise o texto antes de enviar. Variáveis de modelo não preenchidas impedem a aprovação.
- **Minuta sem aprovador/modelo:** configure o Jurídico e o modelo do serviço antes de enviar.
- **Mais de um contrato principal:** confira os vínculos em Documentos. Não presumimos qual contrato libera a operação.
- **Versão alterada:** recarregue a minuta; outra pessoa salvou antes de você.
- **Sem versão preservada da proposta:** obtenha um novo aceite comercial. Não é possível reconstruir a versão histórica.

## Relacionados
- [Criar e iniciar serviço sem contrato](/ajuda/contracts/criar-servico-sem-contrato)
- [Atualizar negócio](/ajuda/crm/atualizar-negocio)
- [Revisar minuta](/ajuda/contracts/revisar-minuta)
- [Registrar assinatura](/ajuda/contracts/registrar-assinatura)
- [Ativar serviço](/ajuda/contracts/ativar-servico)
- [Aceite do contrato e faturamento](/ajuda/contracts/aceitar-contrato)
- [Concluir a execução de um serviço](/ajuda/contracts/concluir-execucao-servico)

## Signatários por papel
Na preparação do contrato, escolha contatos para CONTRATANTE e CONTRATADO. Inclua testemunhas apenas quando necessário; uma vez incluídas, suas assinaturas são obrigatórias para concluir o documento. A busca permite cadastrar um novo contato com as permissões de contatos. O cadastro deve conter nome e e-mail válidos. Papéis adicionais podem ser incluídos explicitamente.

## Próximas ações, responsáveis e prazos
O quadro **Próximas ações** fica na lateral direita e mostra os encaminhamentos automáticos, responsável, prazo e impedimentos. Proposta aceita → Jurídico prepara a minuta; minuta aceita → Financeiro prepara o contrato e conduz aprovações; contrato aprovado → responsável confere signatários e envia. O envio ao cliente não é automático.

A tarefa vinculada ao negócio aparece em Tarefas e na timeline. Não pode ser encerrada nem ter responsável/prazo trocados fora da jornada. Vencimentos avisam o responsável e o escalonamento configurados. Administradores autorizados podem conferir fontes pendentes ou reprocessar impedimentos, sem duplicar tarefas. Processamento periódico normalmente em até dois minutos; contratos históricos não geram novas minutas apenas por reconciliação.

As aprovações internas também geram tarefas: Jurídico primeiro; Financeiro somente após a aprovação jurídica. Cada solicitação usa o responsável da etapa vigente e o prazo configurado do departamento, sem reduzir a cadeia obrigatória.

Um documento nativo já integralmente assinado também encerra a tarefa de envio, mesmo se os links foram compartilhados manualmente. Negócios removidos cancelam seus encaminhamentos pendentes.

## Começar por outra etapa

1. Na própria jornada do negócio, clique em **Começar por outra etapa**.
2. Escolha **Proposta sem cotação**, **Minuta sem proposta** ou **Contrato sem minuta ou proposta**, conforme as permissões específicas da sua conta.
3. Informe o **Motivo da entrada avulsa**, com pelo menos 10 caracteres. O motivo, autor e data ficam no histórico interno; não aparecem no documento do cliente.
4. Para proposta, continue pelo assistente e revise escopo, valores e aprovação. Para minuta, informe título e texto inicial; o Jurídico receberá a revisão, definirá a empresa WK e aprovará o envio. Para contrato, continue pelo assistente de venda e preencha suas condições.
5. A jornada passa a mostrar o documento escolhido. As etapas anteriores aparecem como **Não utilizadas**, sem visto de aprovação. Documentos históricos sem esse registro não recebem motivo inventado.
6. Depois do aceite de uma minuta criada sem proposta, o Financeiro usa **Conferir e preparar contrato**, informa o valor desta venda e o motivo, e preserva o texto aceito e a empresa WK. Nenhum valor é presumido do negócio.

Criar o documento não aprova, envia, assina, inicia serviço ou gera cobrança. Cada operação mantém suas permissões, responsáveis e validações. Sem a permissão especial, o caminho normal continua disponível. A venda deste negócio não permite selecionar modelo de compra; a contratação da prestadora usa o fluxo separado de compras.

Permissões específicas, além de criação e leitura do documento: `techsales.proposals.create_without_quote.workspace`, `techcontracts.contract_drafts.create_without_proposal.workspace` e `techcontracts.contracts.create_without_origin.workspace`. O administrador concede apenas a quem precisa; não há concessão automática aos cargos.

## Conferências históricas posteriores

Uma divergência material registrada depois de uma atestação, para a mesma evidência e versão, deixa a assinatura da jornada novamente pendente. A atestação anterior continua no histórico como superada; coincidência de hash, sozinha, não a torna válida. Uma nova decisão exige revisão humana autorizada.

O diagnóstico respeita os campos e registros disponíveis ao revisor. Histórico indisponível não é tratado como inexistente e uma comparação incompleta bloqueia a atestação. Os documentos comerciais do cliente permanecem separados dos documentos da prestadora.
