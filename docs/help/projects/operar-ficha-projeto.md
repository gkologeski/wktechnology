---
module_key: projects
slug: operar-ficha-projeto
title: Operar a ficha do projeto
summary: Operar a ficha do projeto no TechProjects: operação, acesso e limites comprovados no código.
article_type: howto
route_pattern: /projects/$id
min_permission: techprojects.projects.view.own
audience: internal
sort_order: 10
version: 11
is_published: true
---

# Operar a ficha do projeto

**Para que serve:** A ficha reúne as operações do projeto sem misturar aprovação de horas com situação da entrega.

**Quem pode fazer:** Membro ativo, no workspace ativo, com o módulo liberado e as capacidades de consulta e ação indicadas na tela. A chave de referência do menu é `techprojects.projects.view.own`; alternativas e escopos constam em [Permissões](/ajuda/projects/permissoes).

**Onde fica:** TechProjects > Projetos (`/projects/$id`).

**Antes de começar:** Confirme o workspace e o período, confira o registro de destino e disponha da permissão para a ação. Para importações, revise a prévia antes da gravação.

## Passo a passo

1. Abra um projeto na listagem ou na árvore lateral e confira seu **Espaço**, origem e indicadores. Com permissão de edição no projeto e leitura de espaços, use o seletor **Espaço** no cabeçalho da ficha para mover o projeto (suas listas acompanham automaticamente).
2. Na aba **Listas e tarefas**, abra uma lista existente, crie uma nova lista vinculada ao projeto (**+ Nova lista**) ou consulte o quadro de tarefas. O painel da tarefa tem Detalhes, Subtarefas, Checklist, Horas e Atividade, com múltiplos responsáveis, comentários permitidos e opção de tela cheia.
3. Na aba Marcos, consulte ou cadastre nome e prazo; valores dependem da permissão correspondente.
4. Use Timesheet para consultar ou registrar data, horas e descrição conforme acesso. Em Membros, selecione usuário e papel; tarifas só aparecem quando autorizadas.
5. Abra as telas de acompanhamento de entrega, horas e aprovação ou financeiro quando precisar dessas operações específicas.

## Resultado esperado

A ficha reúne as operações do projeto sem misturar aprovação de horas com situação da entrega.

## Regras e limites

Tarefas, marcos e membros têm controles próprios. Custo/h e Bill/h são dados sensíveis. Indicadores de rentabilidade não substituem medição nem recebimento.

## Erros comuns

- Registro indisponível ou sem permissão: confira o workspace, o escopo e a capacidade específica; não tente contornar por URL.
- Resultado diferente do esperado: confira filtros, período e confirmação da operação; uma consulta não confirma uma gravação.
- Falha ao salvar: leia a mensagem retornada, corrija os campos ou bloqueios indicados e confirme o estado antes de repetir.

## Relacionados

- [Campos e status](/ajuda/projects/campos-e-status)
- [Permissões](/ajuda/projects/permissoes)
- [Erros comuns](/ajuda/projects/erros-comuns)

![Tela: Operar a ficha do projeto](/help-media/projects/operar-ficha-projeto.webp)

## Atualização de navegação e consistência

**Progresso informado** é o percentual cadastrado no projeto; não é a conclusão das tarefas calculada no Dashboard. Os dois indicadores têm significados distintos.

## Abrir projetos e marcos pela central

Avisos de projeto abrem esta ficha respeitando acesso atual. O endereço com `tab=milestones` seleciona a aba **Marcos**; quando também contém um `milestoneId` válido e autorizado, a linha recebe o destaque **Marco do aviso**. Se o marco não estiver disponível, aparece um aviso sem criar ou concluir registros. As abas e ações mantêm suas permissões próprias.

Em Central de notificações > Regras > TechProjects, **Projeto iniciado** considera somente Planejamento → Ativo; criação/importação já ativa, retomada Em espera e data prevista não equivalem a esse início. **Projeto atrasado** considera Planejamento ou Ativo com vencimento após a publicação, no dia civil seguinte ao prazo em São Paulo, uma ocorrência por prazo e regra. **Marco próximo do prazo** exige Pendente ou Em andamento, sem conclusão, com projeto em Planejamento, Ativo ou Em espera; a antecedência é de 1 a 365 dias, inicialmente 30 editáveis. Não inclui marcos vencidos, não conclui nem cobra. [Configure a regra e suas preferências](/ajuda/core/usar-central-de-notificacoes).

O custo planejado continua nas telas financeiras autorizadas; os avisos do projeto e seus históricos não carregam esse campo.

Início e prazo do projeto, prazo da tarefa e prazo do marco são datas de calendário. A ficha preserva esses dias sem convertê-los em horários. No celular, as abas se acomodam à largura disponível.

## Projetos atendidos e rateio interno

A ficha possui **Compras associadas ao projeto**, uma consulta interna separada de **Origem e cliente**. Acesso ao projeto não concede leitura de contratos, preços ou rateios. Compras e vendas conservam documentos, quantidades e prazos próprios.

Percentuais, saldo e histórico só aparecem com acesso específico ao rateio interno. A distribuição é explícita: campo vazio significa não distribuído, e o saldo permanece **A distribuir**. Um rateio parcial não equivale a custo realizado, pagamento ou cobrança. A operação não recalcula a rentabilidade existente.

Se algum destino deixar de estar disponível, a edição do plano completo fica bloqueada. Falha de consulta é exibida com nova tentativa, não como ausência de vínculos. Mudança de origem ou de vínculos pede revisão; nenhuma distribuição é completada pelas horas vendidas.

[Veja o passo a passo de projetos e rateio](/ajuda/contracts/definir-projetos-rateio).

## Consulta e exportação

Na aba Timesheet, use Anterior e Próxima para consultar todo o histórico em páginas de 100 registros. Uma falha de consulta mostra um aviso e Tentar novamente; ela não significa ausência de apontamentos. As datas preservam o dia cadastrado.

Se houver falha, **Tentar novamente** recarrega a página atual do histórico sem duplicar apontamentos.

## Completar contrato e serviço depois da criação

1. Na ficha do projeto, clique em **Completar vínculos**, quando disponível.
2. Busque e selecione um contrato principal com o mesmo papel do projeto e a mesma empresa canônica. Venda é WK fornecedora; compra é WK contratante.
3. Opcionalmente, selecione um serviço de origem daquele contrato. Execuções avulsas permanecem na ficha de Serviços, mesmo quando já têm associação posterior com contrato: esse vínculo não autoriza associação operacional ao projeto nem cobrança derivada.
4. Confira e clique em **Confirmar vínculos**. O sistema registra ator e valores anteriores e posteriores.

A ação exige leitura e atualização do projeto no seu escopo, além da leitura dos registros escolhidos. Ela apenas completa vínculos ausentes; não substitui vínculos existentes, não transfere arquivos, não modifica horas, prazos ou tarifas e não cria medições ou lançamentos financeiros. Se outro usuário mudar os vínculos, recarregue antes de confirmar. O projeto pode continuar sem contrato. Compras de prestadores para uma entrega de venda usam **Rateio de compras**, mantendo separados os documentos e valores do cliente e da prestadora.

## Ficha unificada em abas

A ficha abre em **Visão geral**, com descrição, indicadores autorizados e equipe. **Listas e tarefas** reúne as listas vinculadas e o quadro paginado existente. **Horas** inclui o histórico paginado, aprovadores, aceite e fechamento. **Entrega e marcos** reúne acompanhamento e marcos técnicos. **Financeiro** preserva medições e rentabilidade, apenas com as permissões próprias. **Vínculos comerciais** reúne origem, contrato/serviço e compras associadas; os vínculos continuam manuais. **Equipe** mantém a gestão de membros.

As abas ficam no endereço e suportam Voltar/Avançar. Links antigos de horas, entrega e financeiro continuam funcionando. Nenhuma aba aprova horas, altera tarifas ou cria projetos automaticamente. Os conteúdos carregam apenas ao abrir a aba.
