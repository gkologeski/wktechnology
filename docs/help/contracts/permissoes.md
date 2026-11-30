---
module_key: contracts
slug: permissoes
title: Permissões do TechContracts
summary: Permissões do TechContracts no TechContracts, com as regras e limites disponíveis no sistema.
article_type: reference
route_pattern: 
min_permission:
audience: internal
sort_order: 3
version: 9
is_published: true
---
# Permissões do TechContracts
## Acesso à Ajuda
Artigos internos usam o acesso ao módulo e às permissões efetivas do workspace. O menu TechContracts não declara uma chave mínima individual por item; estes artigos deixam a chave mínima vazia, sem inventar uma permissão. Isso não libera ações no contrato.

## Recursos e ações
| Área | Recurso / exigência |
|---|---|
| Contratos | techcontracts.contracts: leitura, criação, atualização, exclusão e exportação conforme escopo |
| Mudança de status | Atualização do registro + techcontracts.contract_transition.manage.workspace |
| Ativação manual | Também techcontracts.contract_activation.manage.workspace |
| Aprovações | techcontracts.approvals: view, manage, approve conforme ação |
| Assumir aprovação pendente | techcontracts.approval_substitution.manage.workspace + gestão e aprovação de etapas, leitura e atualização do contrato; exige justificativa e preserva a ordem da cadeia |
| Histórico de aprovação | techcontracts.audit: view |
| Modelos | techcontracts.contract_templates: view, create, update, delete |
| Padrões | techcontracts.defaults: view; salvar exige manage e techcontracts.contracts.update.workspace |
| Serviços | techservice.services: view, create, update, delete no escopo aplicável |
| Criar serviço sem contrato | Leitura e criação de serviços no escopo permitido + techservice.services.create_without_contract.workspace; exige motivo e registra financeiro manual |
| Iniciar sem contrato | Leitura e atualização do serviço + techservice.service_execution.manage.workspace + techservice.services.start_without_contract.workspace; exige início real e motivo, sem geração financeira |
| Concluir execução | Atualização e leitura do serviço + techservice.service_execution.manage.workspace; não concede faturamento |
| Associar contrato posteriormente ao serviço | Leitura e atualização do serviço + techservice.services.associate_contract.workspace + acesso ao contrato; preserva execução e financeiro manual |
| Gerar link de aceite | Leitura e atualização do contrato + techcontracts.contract_acceptance.manage.workspace e techcontracts.esign_share.manage.workspace (Compartilhar links de assinaturas eletrônicas — workspace) |
| Revogar links de aceite | Leitura e atualização do contrato + techcontracts.contract_acceptance.manage.workspace; retirar o acesso ao link não exige a autoridade adicional de compartilhamento |
| Registrar aceite recebido | Leitura e atualização do contrato + techcontracts.contract_acceptance.approve.workspace, com evidência do cliente |
| Liberar faturamento por aceite | Aceite vigente de contrato de prestação + techcontracts.contract_acceptance_billing.manage.workspace, cobrança e criação/leitura financeira verificadas no servidor |
| Associação ao catálogo | Caminho da ficha exige techservice.services.create.own |
| Evidência de assinatura | techcontracts.signature_evidence.view.workspace; gerenciar exige manage.workspace e capacidade do servidor |
| Atestar evidência histórica | techcontracts.signature_evidence.attest.workspace + leitura da evidência e do contrato; revisor independente atesta em 1 etapa; signatários exigem aprovação conjunta por 2 pessoas distintas (com registro de segregação reduzida); bloqueado em modo somente leitura; libera apenas avanço comercial da versão conferida (não libera TechHire nem faturamento) |
| Preparação de assinatura | Também criação em techcontracts.esign no escopo aceito |
| Medições | Leitura do contrato + techprojects.billing_config / measurements / profitability, conforme seção |
| Provisões | techfinance.provisions e acesso a tarifas de TechProjects, conforme ação |

Escopos own, team e workspace não são intercambiáveis. Um botão visível não comprova autorização. Responsável pelo cadastro é informação operacional, não substitui controle de acesso.

A permissão existente **Compartilhar links de assinaturas eletrônicas — workspace** (`techcontracts.esign_share.manage.workspace`) representa a autoridade para compartilhar publicamente o contrato. Gerar links de aceite exige também a permissão específica de aceite. A revogação utiliza a autorização de gerenciar o aceite e o acesso ao contrato. O aceite comercial continua separado da assinatura e não preenche assinaturas do cliente.

## Ações especiais
Enviar, cancelar e compartilhar assinatura, aprovar ou gerar medição e revisar provisões possuem verificações próprias. Acesso ao módulo não concede essas ações. Para mudar acesso, procure o responsável pelas permissões; não use outra conta nem tente contornar pela URL.

## Divergências
O material preserva o comportamento existente. Diferenças entre menu, tela e controle do servidor estão em docs/help/divergencias.md; nenhuma permissão foi ampliada nesta entrega.

## Relacionados
- [Criar e iniciar serviço sem contrato](/ajuda/contracts/criar-servico-sem-contrato)
- [Aprovações](/ajuda/contracts/iniciar-aprovacoes)
- [Medições](/ajuda/contracts/preparar-medicao)
- [Aceite comercial do contrato](/ajuda/contracts/aceitar-contrato)
- [Concluir execução](/ajuda/contracts/concluir-execucao-servico)

Associações posteriores são internas. A consulta dos títulos em **Vínculos posteriores** continua exigindo acesso próprio ao TechFinance; leitura de contratos ou serviços não concede esse acesso. A associação de títulos exige também `techfinance.entries.reconcile_contract.workspace` e atualização do lançamento.

## Projetos atendidos e rateio interno

Na compra, abra **Aditivos e vínculos > Projetos atendidos e rateio**. O quadro relaciona os projetos e negócios autorizados sem trocar as origens do contrato ou copiar documentos e preços entre cliente e prestadora. Na ficha do projeto, **Compras associadas ao projeto** oferece o retorno ao contrato, conforme acesso.

A leitura da distribuição econômica e de seu histórico exige `techcontracts.purchase_allocations.view.workspace`. Alterar exige também `techcontracts.purchase_allocations.manage.workspace`, leitura e edição da compra no escopo do registro e acesso aos projetos e negócios escolhidos. Nenhuma chave é concedida automaticamente aos cargos. Membro ativo, workspace ativo, negação e modo somente leitura continuam obrigatórios. A consulta operacional não retorna percentuais, saldo a distribuir, motivo ou histórico financeiro quando falta a chave de leitura do rateio.

Se algum destino deixar de estar disponível, a edição do plano completo fica bloqueada. Falha de consulta é exibida com nova tentativa, não como ausência de vínculos. Mudança de origem ou de vínculos pede revisão; nenhuma distribuição é completada pelas horas vendidas.

[Veja o passo a passo de projetos e rateio](/ajuda/contracts/definir-projetos-rateio).

## Acesso à comparação de evidências históricas

A chave de atestação não concede leitura de campos econômicos nem de registros relacionados. O diagnóstico preserva as permissões do contrato, dos serviços e dos respectivos campos. Quando a comparação necessária estiver incompleta, a decisão e o PDF neste diálogo ficam bloqueados. O histórico restrito é identificado como indisponível. Em contratos de compra, o diagnóstico não busca minutas nem observações da venda ao cliente.

A conferência mais recente da mesma evidência e versão prevalece: uma divergência material posterior invalida a atestação anterior, mantendo a trilha. Trocar de usuário ou entrar em modo somente leitura reinicia a conferência da interface. Nenhuma dessas operações assina o contrato, libera o TechHire ou cria lançamentos financeiros.

A rotina de atestação histórica não libera contratos com pessoa física (PF), mesmo para quem possui a chave específica. O PDF e o histórico existentes permanecem preservados; a regularização deve ser encaminhada ao responsável.
