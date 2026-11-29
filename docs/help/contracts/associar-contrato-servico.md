---
module_key: contracts
slug: associar-contrato-servico
title: Associar um contrato ao serviço iniciado sem contrato
summary: Registre o vínculo posterior, com motivo e histórico, preservando execução, documentos e financeiro manual.
article_type: howto
route_pattern: /services/$id
min_permission: techservice.services.associate_contract.workspace
audience: internal
sort_order: 86
version: 1
is_published: true
---
# Associar um contrato ao serviço iniciado sem contrato

**Para que serve:** Relacionar um contrato existente ao serviço operacional que nasceu sem contrato, sem reescrever sua origem ou emitir cobrança.
**Quem pode fazer:** Membro ativo no workspace, com leitura e atualização do serviço no escopo do registro, `techservice.services.associate_contract.workspace` e acesso ao contrato escolhido. Somente leitura e simulação de cargo não permitem gravar.
**Onde fica:** TechContracts > Serviços em execução > ficha do serviço > **Contrato associado posteriormente** (`/services/$id`).
**Antes de começar:** Confira o papel da empresa do workspace. Uma prestação ao cliente exige contrato de venda; contratação de uma prestadora exige contrato de compra. Contratos e seus próprios aceites, aprovações e assinaturas continuam nos fluxos oficiais.

## Passo a passo

1. Abra a ficha do serviço e confira o histórico de entrada, início e conclusão. Eles serão preservados.
2. Em **Contrato associado posteriormente**, clique em **Associar contrato**.
3. Na etapa **Contrato**, digite pelo menos dois caracteres e selecione o contrato existente entre as opções compatíveis. Digitar o nome não cria um contrato. Se precisar preparar outro documento, conclua o cadastro no fluxo próprio antes de associar.
4. Em **Motivo**, explique a relação com pelo menos 10 caracteres. Esse texto fica no histórico interno.
5. Em **Conferência**, revise o contrato e o motivo. Confirme que a ação não gera cobranças ou pagamentos nem muda datas, quantidades, origem ou conclusão da execução.
6. Clique em **Confirmar associação**. Confira o contrato, o responsável, a data e o motivo no cartão. Na ficha do contrato, a seção **Vínculos posteriores** permite retornar ao serviço, conforme seu acesso.

## Resultado esperado

O contrato aparece como associação posterior. A origem operacional continua preservada e a execução mantém **Financeiro manual**. O vínculo não é incorporado ao documento original ou ao pacote de assinatura.

## Regras e limites

- A associação não aceita nem assina o contrato, não aprova etapas e não reinicia ou conclui a prestação.
- Venda e compra permanecem separadas. A prestadora não recebe dados, condições ou documentos comerciais do cliente por essa associação.
- Um contrato com contraparte PF explicitamente identificada pode ter associação documental ao serviço. A associação financeira possui restrição própria: contrato identificado somente por contato PF não é compatível com a conciliação de títulos que exige empresa contraparte identificada.
- Este procedimento não associa projetos, não faz rateio e não cria ou liquida lançamentos.
- O vínculo é registrado com usuário, data e motivo. Confira o contrato e o motivo. Depois de confirmada, esta associação não pode ser alterada nesta tela.
- Repetir a confirmação preserva o vínculo já registrado; não crie outro serviço ou contrato para contornar uma falha.
- Se o acesso ao contrato for retirado, o cartão poderá informar somente que há um vínculo registrado, sem exibir dados do documento.
- A coluna Contrato da lista continua representando a origem canônica. A associação posterior é consultada separadamente na ficha e em **Vínculos posteriores** do contrato.

## Erros comuns

- **Associar contrato não aparece:** confira a permissão específica, o escopo do serviço e o acesso aos contratos. Um vínculo já existente também não pode ser substituído nesta tela.
- **Contrato não aparece na busca:** confira o papel da operação, o contexto e suas permissões. Ausência de opção não comprova que o contrato não exista no sistema.
- **Falha na busca:** use **Tentar novamente**; uma falha não é lista vazia.
- **Falha na confirmação:** mantenha a seleção e o motivo, confira o resultado e repita a mesma confirmação, se necessário. Troca de usuário, workspace ou permissões fecha o contexto anterior.

## Relacionados

- [Criar e iniciar serviço sem contrato](/ajuda/contracts/criar-servico-sem-contrato)
- [Editar serviço](/ajuda/contracts/editar-servico)
- [Consultar contratos](/ajuda/contracts/consultar-contratos)
- [Associar lançamento existente ao contrato](/ajuda/finance/associar-lancamento-contrato)
- [Permissões do TechContracts](/ajuda/contracts/permissoes)
