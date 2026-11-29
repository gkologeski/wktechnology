---
module_key: finance
slug: consultar-lancamento
title: Consultar lançamento e suas parcelas
summary: Consultar lançamento e suas parcelas no TechFinance: operação, acesso e limites confirmados no código.
article_type: howto
route_pattern: /finance/entries/$id
min_permission: techfinance.entries.view.own
audience: internal
sort_order: 80
version: 4
is_published: true
---
# Consultar lançamento e suas parcelas

**Para que serve:** Consultar lançamento e suas parcelas, usando os controles disponíveis nesta tela.

**Quem pode fazer:** Membro ativo no workspace, com módulo liberado e acesso de leitura ao recurso `techfinance.entries`. Ações de escrita exigem a permissão específica e, quando aplicável, autorização sobre cada registro; ver [Permissões](/ajuda/finance/permissoes).

**Onde fica:** TechFinance > Financeiro > Consultar lançamento e suas parcelas (`/finance/entries/$id`).

**Antes de começar:** Confira o workspace e suas permissões; utilize somente registros aos quais tem acesso. Para operações externas, confirme a disponibilidade do adaptador e o modo de execução.

## Passo a passo
1. Abra a descrição do título em A receber ou A pagar.
2. Confira Valor total, Em aberto, Status e a seção Dados.
3. Consulte parcelas e histórico de pagamentos.
4. Use Cancelar somente se a capacidade do registro permitir.
5. Para remover parcelas em aberto, confira a confirmação e os totais excluídos e mantidos retornados.

## Resultado esperado
Ficha consultada com vínculos, pagamentos e situação atual.

## Regras e limites
- A ficha não é um editor genérico de todos os campos.
- Cancelamento, exclusão, baixa e estorno são operações diferentes e possuem autorização própria.
- Registros indisponíveis não devem ser tratados como inexistentes em todo o sistema.

### Campos e controles
Contraparte; categoria; competência; vencimento; valores; status; notas quando presentes; informações de parcelamento e pagamentos.

## Erros comuns
Se a tela ou ação estiver indisponível, confira permissões e acesso ao registro. Em falha de gravação, não presuma sucesso: recarregue a consulta antes de repetir. Ausência de resultados pode decorrer de filtros ou do escopo autorizado.

## Relacionados
- [Campos e status](/ajuda/finance/campos-e-status)
- [Permissões](/ajuda/finance/permissoes)
- [Erros comuns](/ajuda/finance/erros-comuns)

![Tela: Consultar lançamento e suas parcelas](/help-media/finance/consultar-lancamento.webp)
<!-- evidência: src/routes/_authenticated/finance.entries.$id.tsx -->

## Abrir um lançamento pelo aviso

Os avisos **Conta a pagar/receber do dia** e **Conta a pagar/receber vencida** abrem esta ficha pelo ID exato, independentemente da página ou filtro da lista. Acesso continua sujeito a membership ativo, workspace atual, leitura do registro e escopo own/team/workspace aplicável. Baixas e histórico de pagamentos têm autorização própria; leitura do título não concede permissão para pagar, receber, reverter, cancelar ou excluir parcelas.

Aguarde a leitura fresca. Durante revalidação, a ficha e uma baixa em edição ficam ocultas e bloqueadas, preservando os campos apenas na mesma identidade. Se saldo, situação ou capacidade mudar, feche a baixa e confira o lançamento atualizado antes de abrir outra. Erro, revogação ou troca de usuário/workspace retira o conteúdo antigo. O link não abre a baixa automaticamente e nunca movimenta dinheiro, registra recebimento ou envia cobrança.

Vencimento, competência e data de baixa são datas civis; não há hora implícita nesses campos. Avisos e seus históricos usam texto neutro, sem transportar valores, saldo, notas privadas ou dados bancários.

## Associar um título independente ao contrato

Quando o título é manual e ainda não tem vínculo canônico com contrato, o cartão **Associar lançamento existente** permite registrar a associação posterior, conforme capacidade do registro, permissão `techfinance.entries.reconcile_contract.workspace` e leitura do contrato. Um serviço é opcional quando o título não tem esse vínculo. Se já houver serviço no lançamento, ele precisa ser associado àquele contrato primeiro e confirmado explicitamente; não é substituído.

A confirmação preserva valores, vencimentos, saldo, situação e baixas. Ela não cria outro título e não movimenta dinheiro. Novas gerações automáticas desse contrato ficam bloqueadas para evitar duplicidade, mantendo a conferência financeira manual. A associação aparece no histórico do cartão e em **Vínculos posteriores** na ficha do contrato.

- [Associar lançamento existente ao contrato](/ajuda/finance/associar-lancamento-contrato)

Para associar um título, identifique primeiro a empresa cliente ou fornecedora em sua contraparte. Contratos de pessoa física identificada somente por contato não são compatíveis com esta associação financeira; não há correspondência por nome ou valor.

Se a contraparte empresa estiver ausente, use **Identificar empresa do lançamento** no cartão, selecione um cadastro existente e confirme **Salvar empresa do lançamento**. Esse ajuste é explícito, exige atualização do título e leitura de empresas e altera somente a referência de empresa. Aguarde a releitura antes de associar o contrato. A seleção não salva nem gera obrigação ou baixa.

**Contrato / serviço de origem** identifica os vínculos do registro original. **Sem vínculo de origem** é diferente de **Vínculo de origem indisponível**, que não confirma ausência do cadastro. Associações internas posteriores são consultadas no cartão próprio e não reescrevem a origem do título.
