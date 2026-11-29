---
module_key: contracts
slug: consultar-servicos
title: Consultar serviços em execução
summary: Consultar serviços em execução no TechContracts, com as regras e limites disponíveis no sistema.
article_type: howto
route_pattern: /services
min_permission:
audience: internal
sort_order: 80
version: 4
is_published: true
---
# Consultar serviços em execução
**Para que serve:** Consultar serviços em execução.
**Quem pode fazer:** Quem tem leitura de techservice.services no escopo aplicável.
**Onde fica:** TechContracts > Contratos (/services).
**Antes de começar:** Serviços cadastrados em contratos ou pelo fluxo autorizado de serviço sem contrato.

## Passo a passo
1. Abra "Serviços em execução".
2. Use "Buscar por nome…".
3. Filtre por "Tipo", "Status" e "Responsável".
4. Alterne entre tabela e kanban. Configure as colunas da tabela conforme necessário.
5. Clique no nome para abrir o serviço ou na coluna "Contrato de origem" para abrir o contrato. Serviços sem contrato exibem **Financeiro manual**.
6. Para preparar uma nova execução antes da formalização, use **Novo serviço sem contrato**, quando autorizado, e siga o procedimento próprio.
![Tela: Consultar serviços em execução, sem dados pessoais reais](/help-media/contracts/consultar-servicos.webp)

## Resultado esperado
Lista dos serviços aos quais você tem acesso, com ou sem contrato.

## Regras e limites
- Tipos: Recorrente, Único, Por marco, Por uso. Status: Pendente, Ativo, Pausado, Cancelado, Concluído.
- Valor = quantidade × preço unitário.
- A tela consulta até 200 registros. A seleção global usa uma busca de IDs separada e não corresponde apenas aos registros visíveis.
- "Limpar filtros" limpa tipo, status e responsável, mas não a busca por nome.
- **Novo serviço sem contrato** exige a permissão específica e registra uma operação pendente, sem preço ou geração financeira. Catálogo de Serviços é um cadastro reutilizável; não representa uma execução.
- Para operações sem contrato, quantidade e unidade representam o trabalho. A lista não apresenta o zero financeiro como preço acordado nem sugere cadência de cobrança.

## Erros comuns
Sem resultado: confira os filtros, a busca e seu acesso ao serviço.

## Relacionados
- [Criar e iniciar serviço sem contrato](/ajuda/contracts/criar-servico-sem-contrato)
- [Editar serviço](/ajuda/contracts/editar-servico)
- [Visão geral](/ajuda/contracts/visao-geral)
- [Permissões](/ajuda/contracts/permissoes)

## Associação posterior

A coluna Contrato de origem representa a origem canônica do serviço. Para um serviço criado sem contrato, abra a ficha e consulte **Contrato associado posteriormente**. O vínculo interno não substitui a origem nem retira **Financeiro manual**. Na ficha do documento, **Vínculos posteriores** permite voltar ao serviço conforme seu acesso.

- [Associar contrato ao serviço](/ajuda/contracts/associar-contrato-servico)

**Origem sem contrato** descreve como o serviço foi criado e não significa que uma associação posterior tenha sido perdida. **Contrato de origem indisponível** indica que há uma referência original cuja consulta não pôde ser exibida; isso não classifica o serviço como financeiro manual. Confira o vínculo posterior no cartão próprio da ficha.
