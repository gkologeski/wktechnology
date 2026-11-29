---
module_key: contracts
slug: criar-servico-sem-contrato
title: Criar e iniciar um serviço sem contrato
summary: Registre a execução autorizada antes da formalização, com motivo e histórico, mantendo o financeiro manual.
article_type: howto
route_pattern: /services
min_permission:
audience: internal
sort_order: 85
version: 2
is_published: true
---
# Criar e iniciar um serviço sem contrato

**Para que serve:** Preparar e registrar uma prestação autorizada quando o contrato ainda não existe. A execução e o financeiro permanecem separados.
**Quem pode fazer:** Membro ativo com leitura e criação de serviços no escopo permitido e `techservice.services.create_without_contract.workspace`. Iniciar exige leitura e atualização do serviço, `techservice.service_execution.manage.workspace` e `techservice.services.start_without_contract.workspace`. Nenhuma dessas ações concede acesso financeiro.
**Onde fica:** TechContracts > Serviços em execução (`/services`). A jornada do negócio também oferece a criação vinculada àquela venda, conforme seu acesso.
**Antes de começar:** Confirme a autorização para executar, o papel da empresa do workspace, o trabalho e as datas reais. A criação não substitui proposta, aceite, aprovação ou assinatura.

## Passo a passo

1. Abra **Serviços em execução** e escolha **Novo serviço sem contrato**.
2. Informe o papel da empresa do workspace: prestadora do serviço ao cliente ou contratante de uma prestadora. Na jornada do negócio, o papel é de prestação ao cliente e o vínculo com a venda permanece interno. Uma operação de compra não recebe esse negócio nem os preços do cliente.
3. Preencha nome, descrição, tipo, quantidade, unidade e datas, quando conhecidas. Os tipos Único, Recorrente, Por uso e Por marco classificam a operação; nenhum deles agenda cobrança neste fluxo.
4. Informe o motivo com pelo menos 10 caracteres e crie o serviço. Ele começa **Pendente**, com **Financeiro manual**. Motivo, autor e data ficam no histórico interno.
5. Abra a ficha e use **Iniciar execução**. Na janela **Iniciar execução sem contrato**, informe a data real do início e a justificativa. Confirme para registrar a execução como **Ativa**.
6. Ao entregar o trabalho, use **Concluir execução**, informe a data real da conclusão e a comprovação. A conclusão é registrada separadamente do início.
7. Caso seja necessário registrar pagamento ou recebimento, use os lançamentos manuais do TechFinance com suas permissões próprias. Este procedimento não cria, liquida nem concilia valores automaticamente.

## Resultado esperado

O serviço pode estar preparado, em execução ou concluído sem contrato. A ficha mostra sua origem e o início efetivamente registrados. Nenhum contrato, assinatura, aceite ou lançamento financeiro é inventado.

## Regras e limites

- Quantidade e unidade representam o trabalho. Zero no armazenamento financeiro não representa preço acordado: este formulário não recebe preço, moeda ou cadência de cobrança.
- O fim não pode ser anterior ao início. A data efetiva de início não pode ser futura; a conclusão deve ser real, igual ou posterior ao início e não futura.
- A criação e o início têm permissões específicas, além dos direitos normais sobre o serviço. A conclusão exige sua autorização de execução própria.
- Repetir a mesma confirmação não cria outro serviço, outro início ou outra cobrança. Se houver falha, mantenha o formulário e confira o resultado antes de tentar novamente.
- Não há liberação por assinatura, aceite ou rotina automática para essa origem operacional. Os lançamentos financeiros manuais continuam independentes.
- Workflows podem continuar emitindo avisos e executando tarefas não financeiras. Quando a origem é esse serviço sem contrato, ações de criação, alteração ou exclusão de obrigações financeiras são bloqueadas e o motivo fica no histórico da execução do Workflow. Registrar valores manualmente no TechFinance continua exigindo suas alçadas próprias.
- Cliente e prestadora mantêm seus próprios documentos e condições. O vínculo interno com um negócio não compartilha preços ou documentos entre eles.
- Cargos, aprovadores e permissões existentes permanecem preservados. Uma conta sem autorização não pode contornar a ação alterando Status ou Próxima cobrança.
- Para regularizar o vínculo depois, use **Contrato associado posteriormente** na ficha, com sua permissão específica. O financeiro permanece manual. Lançamentos já existentes são associados separadamente no TechFinance; não crie contrato ou título fictício para suprir a ausência de vínculo.

## Erros comuns

- **Ação indisponível:** confira a permissão específica, o escopo do serviço e se o workspace e a conta estão ativos. O modo de somente leitura não permite essas operações.
- **Motivo insuficiente:** descreva a autorização e a necessidade de iniciar sem contrato com pelo menos 10 caracteres.
- **Data inválida:** confira o dia real e a relação entre início e conclusão.
- **Ativação com cobrança recusada:** serviços sem contrato usam **Iniciar execução**, com financeiro manual.

## Relacionados

- [Consultar serviços](/ajuda/contracts/consultar-servicos)
- [Editar serviço](/ajuda/contracts/editar-servico)
- [Concluir execução](/ajuda/contracts/concluir-execucao-servico)
- [Permissões do TechContracts](/ajuda/contracts/permissoes)
- [Acompanhar a jornada comercial e contratação](/ajuda/crm/acompanhar-jornada-de-contratacao)

- [Associar contrato ao serviço](/ajuda/contracts/associar-contrato-servico)
- [Associar lançamento existente ao contrato](/ajuda/finance/associar-lancamento-contrato)
