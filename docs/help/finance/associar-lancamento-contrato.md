---
module_key: finance
slug: associar-lancamento-contrato
title: Associar um lançamento existente ao contrato
summary: Relacione um título independente ao contrato e, opcionalmente, ao serviço já associado, sem duplicar valores ou registrar baixas.
article_type: howto
route_pattern: /finance/entries/$id
min_permission: techfinance.entries.reconcile_contract.workspace
audience: internal
sort_order: 81
version: 1
is_published: true
---
# Associar um lançamento existente ao contrato

**Para que serve:** Registrar a relação entre um lançamento independente já existente e o contrato correto. Não é conciliação bancária e não cria títulos ou pagamentos.
**Quem pode fazer:** Membro ativo com leitura e atualização do lançamento no escopo permitido, `techfinance.entries.reconcile_contract.workspace` e acesso ao contrato. O servidor confere novamente o registro e a compatibilidade. Selecionar um serviço também exige que ele esteja associado ao contrato e disponível para consulta.
**Onde fica:** TechFinance > A receber ou A pagar > ficha do lançamento > **Associar lançamento existente** (`/finance/entries/$id`).
**Antes de começar:** Confirme que este é o título correto e evite cadastrar outro para representar a mesma obrigação. Este fluxo é para lançamentos independentes; vínculos canônicos já existentes permanecem no fluxo original. A empresa cliente ou fornecedora precisa estar identificada na contraparte do lançamento. Contratos com pessoa física identificada somente por contato não são compatíveis com esta operação financeira; não tente reconhecer uma pessoa pelo nome, valor ou semelhança de cadastro.

## Passo a passo

1. Abra o lançamento e confira descrição, direção, moeda, valor, vencimento, saldo e situação na própria ficha.
2. Se a empresa contraparte ainda não estiver identificada, em **Empresa contraparte do lançamento** clique em **Identificar empresa do lançamento**. Busque e selecione uma empresa existente, confira o cadastro e clique em **Salvar empresa do lançamento**. Selecionar na busca não salva. Esta é uma edição explícita dos dados do título, anterior à associação, e altera somente sua empresa contraparte; exige atualização do lançamento e leitura da empresa.
3. Aguarde a releitura do título. Em **Associar lançamento existente**, clique em **Associar ao contrato**. Não mantenha uma identificação de empresa em edição enquanto confirma o vínculo.
4. Na etapa **Contrato**, busque e selecione um contrato existente. Uma conta a receber usa contrato de prestação ao cliente; uma conta a pagar usa contrato de compra. A busca oferece somente opções compatíveis e visíveis.
5. Se o título ainda não tem serviço, o campo **Serviço já associado ao contrato** é opcional. Se já existe um serviço vinculado ao lançamento, associe esse serviço ao contrato primeiro e confirme explicitamente o mesmo serviço na seleção; não é permitido substituí-lo. Esta etapa não cria nem associa um novo serviço.
6. Em **Motivo**, justifique o vínculo com pelo menos 10 caracteres.
7. Em **Conferência**, revise o contrato e o serviço, quando escolhido. Confira que nenhum título ou baixa será criado e que valores, moeda, vencimentos, saldo e situação serão preservados.
8. Leia a consequência antes de confirmar: **Lançamentos deste contrato serão conciliados manualmente; gerações automáticas ficam bloqueadas para evitar duplicidade.**
9. Clique em **Confirmar associação**. Confira o histórico no cartão e os links de retorno em **Vínculos posteriores**, na ficha do contrato.

## Resultado esperado

O título existente passa a ter uma associação interna posterior, com responsável, data e motivo. Nenhuma baixa, recebimento, pagamento, nota, boleto ou novo título é gerado. A conferência dos lançamentos desse contrato passa a ser manual para evitar nova geração da mesma obrigação.

## Regras e limites

- A associação não altera o título original, seus pagamentos, sua origem ou os documentos assinados. A edição anterior **Salvar empresa do lançamento** é uma ação separada e explícita de identificação da contraparte, com autorização própria; não ocorre ao escolher o contrato.
- A conciliação exige uma empresa contraparte identificada e compatível. Ausência de empresa não equivale a correspondência com qualquer pessoa física. A associação documental do serviço pode aceitar uma contraparte PF explícita, mas isso não habilita esta operação financeira com contrato identificado somente por contato.
- Não use o fluxo de conciliação bancária para essa operação. Extrato, pagamento, baixa e associação ao contrato são registros diferentes.
- A associação é de um lançamento inteiro. Não há divisão de valores, rateio entre serviços ou compensação entre venda e compra nesta tela.
- O serviço escolhido precisa ter sido associado ao mesmo contrato pelo fluxo autorizado. Quando o lançamento já tem serviço, esse vínculo original é preservado e sua confirmação é obrigatória. A seleção não copia preço ou quantidade entre cliente e prestadora.
- Confira o contrato e o motivo. Depois de confirmada, esta associação não pode ser alterada nesta tela. Repetir a mesma confirmação não cria outro vínculo nem duplica o título.
- Assinatura, aceite comercial e aprovações mantêm suas exigências próprias. Associar um título não comprova nenhuma dessas etapas.
- Falta de acesso aparece como indisponibilidade; não significa saldo zero, inexistência de títulos ou ausência de contrato.

## Erros comuns

- **A ação não aparece:** confira a empresa identificada, a permissão específica e a atualização do registro. A capacidade do lançamento e o acesso ao contrato são conferidos separadamente. A edição da empresa exige também leitura de empresas; ela fica indisponível depois da associação.
- **Contrato não aparece:** confira a direção da conta, o papel do contrato, o contexto e o acesso ao documento.
- **Serviço não aparece:** confira se já foi associado ao contrato e se sua conta pode consultá-lo. Você pode manter a associação somente ao contrato.
- **Falha na consulta:** use **Tentar novamente**. Não escolha outro título ou crie um novo apenas porque a consulta falhou.
- **Falha na confirmação:** confira o resultado antes de repetir; a seleção e o motivo ficam preservados no mesmo contexto.

## Relacionados

- [Consultar lançamento e parcelas](/ajuda/finance/consultar-lancamento)
- [Criar lançamento financeiro](/ajuda/finance/criar-lancamento)
- [Associar contrato ao serviço](/ajuda/contracts/associar-contrato-servico)
- [Consultar contratos](/ajuda/contracts/consultar-contratos)
- [Permissões do TechFinance](/ajuda/finance/permissoes)
