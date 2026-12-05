---
module_key: projects
slug: operar-delivery
title: Configurar a entrega de negócios ganhos
summary: Entrega de negócios no TechProjects: criação automática desativada e vínculo manual a projetos existentes.
article_type: howto
route_pattern: /projects/settings/delivery
min_permission: 
audience: internal
sort_order: 70
version: 3
is_published: true
---
# Configurar a entrega de negócios ganhos

**Para que serve:** Consultar a política de entrega de negócios, acompanhar pendências de revisão e configurar opções auxiliares para vínculos manuais entre negócios e projetos do TechProjects. A criação automática de projetos ao ganhar um negócio foi desativada para todas as modalidades.

**Quem pode fazer:** Membro ativo, no workspace ativo, com o módulo liberado e as capacidades de consulta e ação indicadas na tela. Configurações administrativas e ações sensíveis exigem autorização própria; menu visível não concede a ação.

**Onde fica:** TechProjects > Entrega de negócios (`/projects/settings/delivery`).

**Antes de começar:** Confirme o workspace ativo e disponha da permissão de gestão da área de entrega.

## Passo a passo
1. Abra TechProjects > Configurações > Entrega de negócios para conferir os indicadores de fila, projetos vinculados e revisões abertas.
2. Ajuste, se necessário, a opção de grupos de entrega por item ou o responsável operacional padrão usado em ações manuais e salve a política.
3. Para associar um negócio ganho a um projeto já existente (por exemplo, complemento de horas em Fábrica de software ou Consultoria), abra a ficha do negócio na aba **Entrega** e use **Vincular existente**, ou acesse **Conciliação > Negócios**.
4. Caso um negócio com projeto vinculado saia da etapa de ganho ou mude de empresa, revise o alerta na ficha do negócio sem alterar o projeto automaticamente.

## Resultado esperado
Nenhum negócio marcado como Ganho cria projeto automaticamente no TechProjects; todos os vínculos entre negócios e projetos são feitos sob demanda por ação manual.

## Regras e limites
- **Criação automática desativada:** vale para todas as modalidades — Outsourcing (onde cada negócio pode ser um profissional da mesma empresa cliente), Fábrica de software e Consultoria (onde complementos de horas devem ser vinculados a projetos existentes) e Hunting (cuja entrega ocorre no TechHire).
- **Ação de workflow legada:** fluxos antigos que ainda contenham o passo “Criar ou vincular projeto de entrega” registram o passo como ignorado (`auto_creation_retired`) sem criar projetos.
- **Controle de duplicidade:** o vínculo manual impede ligar o mesmo negócio/grupo duas vezes e nunca apaga projetos ou horas quando um negócio sai de ganho.

## Erros comuns
- Tentativa de ativar a criação automática: a opção permanece desativada na interface e recusada no servidor e no banco de dados.
- Registro indisponível ou sem permissão: confira o workspace, o escopo e a capacidade específica; não tente contornar por URL.
- Resultado diferente do esperado: confira filtros, período e confirmação da operação; uma consulta não confirma uma gravação.
- Falha ao salvar: leia a mensagem retornada, corrija os campos ou bloqueios indicados e confirme o estado antes de repetir.

## Relacionados
- [Campos e status](/ajuda/projects/campos-e-status)
- [Permissões](/ajuda/projects/permissoes)
- [Erros comuns](/ajuda/projects/erros-comuns)

![Tela: Configurar a entrega de negócios ganhos](/help-media/projects/operar-delivery.webp)
