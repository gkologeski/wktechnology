# Parar a criação automática de projetos em negócios ganhos

Porte P · estimativa 30–45 min.

## Situação confirmada
- O workspace WK está com a entrega automática ligada desde 20/10/2026: ao marcar um negócio como Ganho, o sistema enfileira e cria um projeto no TechProjects.
- Hoje existem 6 projetos ligados a negócios (3 deles são os de Hunting SANCON, vazios) e 1 pendência com falha na fila.

## O que muda
1. Negócio ganho deixa de criar projeto para qualquer modalidade (Outsourcing, Fábrica de software, Consultoria, Hunting).
2. A pendência que ainda está na fila é cancelada, para não gerar projeto depois.
3. Vincular um negócio a um projeto existente continua possível manualmente (ex.: complemento de horas no projeto que já existe).
4. Na tela de configuração da entrega, a opção de criação automática some/fica indisponível com a explicação do motivo.
5. Os 6 projetos já existentes não são apagados. Os 3 de Hunting (vazios) ficam listados para você decidir à parte se arquiva.
6. Artigo da Ajuda atualizado.

## Detalhes técnicos
- Migration nova: desligar `deal_delivery_policies.enabled` no workspace e alterar `deal_delivery_on_deal_change` para não enfileirar jobs; `deal_delivery_run_job`/ensure retornam `skipped: auto_creation_retired` (defesa extra, inclusive para outros workspaces). Cancelar jobs `pending/failed` com motivo.
- `deal_delivery_link_core` (vínculo manual) intocado; eventos de revisão (negócio saiu de ganho, empresa mudou) preservados.
- UI de política: travar o toggle; texto explicativo. Atualizar `src/lib/projects/AGENTS.md` e `docs/architecture/deal-delivery.md`.
- Teste: negócio movido para Ganho não gera job nem projeto; vínculo manual segue funcionando. Gates `permissions:check`, Ajuda, lint, build.
