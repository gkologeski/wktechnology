# P13 — Associação posterior e conciliação financeira

Registro de implementação e validação local. Não certifica CI, aplicação de migrações, publicação ou aceite em produção.

## Resultado e arquitetura

- Execuções criadas sem contrato podem receber uma associação interna posterior, sem preencher `services.contract_id` ou alterar o documento assinado.
- Um lançamento financeiro manual existente pode ser associado a um contrato e, opcionalmente, a uma execução já associada ao mesmo contrato. A operação não cria títulos, parcelas, pagamentos ou baixas.
- As migrações `0502_service_contract_association` e `0503_financial_contract_reconciliation` usam relações privadas, imutáveis e separadas das linhas públicas. Motivo e identificador da operação registram autoria e permitem repetição idempotente; conflitos não sobrescrevem o histórico.
- Conciliação e geração financeira compartilham locks por contrato. O transporte financeiro de Workflows revalida executor, versão e origem atual na mesma transação da escrita. Recibos privados preservam a proveniência de novos títulos gerados mesmo quando não contêm FKs comerciais; não há inferência ou backfill histórico.
- A geração automática fica bloqueada para contratos conciliados. Operações manuais autorizadas do Financeiro e o fluxo canônico de pagamentos permanecem independentes.

## Permissões e privacidade

| Operação | Ação adicional | Verificações cumulativas |
| --- | --- | --- |
| Associar execução | `techservice.services.associate_contract.workspace` | Leitura/edição do serviço, leitura atual do contrato e políticas RLS reais |
| Conciliar título | `techfinance.entries.reconcile_contract.workspace` | Leitura/edição do lançamento, leitura atual do contrato e do serviço opcional, quando informado |

As ações não concedem acesso automaticamente a cargos. Workspace e membro ativos, negações explícitas, modo somente leitura e restrições de registro continuam obrigatórios. A prova de edição usa o sujeito sem bypass e `SELECT FOR UPDATE`, sem atualizar artificialmente a linha.

Papel, direção financeira, moeda, empresa contraparte e entidade legal devem ser compatíveis. Venda ao cliente e compra da prestadora permanecem separadas; a associação não copia preços, documentos ou escopo entre as partes. Uma revogação de acesso ou mudança da identidade do alvo oculta a projeção do vínculo, preservando sua existência e auditoria. A consulta reversa de lançamentos exige acesso próprio ao Financeiro e não retorna valores.

Tabelas privadas não possuem acesso direto de API. Os auxiliares de automação e o escritor checked são restritos a `service_role`; continuam dependentes da autorização canônica e não concedem permissões humanas.

## Limites explícitos

- Conciliação financeira exige empresa contraparte canônica no título e no contrato. Contratos PF identificados somente por contato não são conciliados por coincidência de campos vazios, nome ou valor; o título não possui identidade financeira de contato que permita esse vínculo. A associação de execução a contrato pode atender PF com identidade explícita.
- Não há correspondência automática, alteração de valores/vencimentos/status, conciliação por semelhança nem fabricação de aceite ou assinatura.
- Associações de projetos, alocações e apuração de rentabilidade pertencem aos pacotes posteriores.
- Não foram autorizados registros fictícios em produção. Leituras de preservação usam apenas contagens e digests agregados.

## Evidência local disponível

| Verificação | Resultado registrado |
| --- | --- |
| PostgreSQL 16 nativo: instalação, permissões/RLS, isolamento, imutabilidade e preservação | 52/52 aprovados, zero casos pendentes |
| Componentes e fluxos de UI, incluindo origem real e contexto de acesso | 86/86 aprovados |
| Domínio, APIs e proteção financeira de Workflows | 143/143 aprovados |
| Payload dos criadores financeiros nomeados | 2/2 aprovados, com e sem contrato |
| Worker canônico real e concorrência | Incluídos nos 52 casos PostgreSQL: ambas as ordens observaram bloqueio advisory real e rejeição da operação conflitante |

As evidências locais ficam em `outputs/service-contract-reconciliation-package13-2026-11-29/qa` no projeto de trabalho. Contagens de rodadas distintas não devem ser somadas como uma execução única.

Os testes PostgreSQL executam funções e políticas reais, com claims configuradas no banco descartável. Isso testa RLS e autorização SQL, mas não equivale a login GoTrue nem comprova sozinho uma sessão JWT real no aplicativo publicado.

O instalador preparado exige base de migração, bytes de um commit Git revisado, corpos/owners/ACLs esperados e preservação de dados, grants e ledgers anteriores. O ensaio termina em `ROLLBACK`; aplicação e publicação dependem da revisão e da CI final. O responsável pela entrega atualizará este registro com os resultados finais.
