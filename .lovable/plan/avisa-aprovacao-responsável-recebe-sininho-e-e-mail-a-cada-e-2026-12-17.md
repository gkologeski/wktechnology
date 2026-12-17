# AVISA-APROVACAO — Responsável recebe sininho e e-mail a cada etapa pendente

Porte **M**, estimativa de **3–5 horas** para implementação, migration, testes, documentação e validação na prévia, mais o tempo da CI. A publicação fica para uma autorização separada.

## Situação confirmada

- O fluxo atual cria tarefa e aviso no sininho pelo processamento periódico dos encaminhamentos contratuais, normalmente em até dois minutos, mas não envia e-mail nessas etapas.
- A configuração WK já está ativa com **Sabrina Maciel no Jurídico** e **Aline Wolf no Financeiro**. Não existe responsável de Compras na configuração.
- A cadeia de compra exige **Compras → Financeiro → Jurídico**; a de prestação exige **Jurídico → Financeiro**. Hoje os encaminhamentos automáticos de aprovação cobrem Jurídico e Financeiro, sem a etapa de Compras.
- Há uma compra criada hoje com etapas pendentes ainda sem aprovador atribuído. Nenhuma notificação de aprovação pendente foi localizada para essa cadeia.
- O domínio de envio de e-mails do app está ativo. Não há política coletiva de e-mail da central configurada; esta regra direta não dependerá de um Workflow criado pelo usuário.

## Comportamento esperado

1. Ao iniciar ou reiniciar uma cadeia, somente a **primeira etapa liberada** avisa seu responsável.
2. Depois de uma aprovação, somente a **nova etapa liberada** avisa o responsável seguinte. Etapas futuras não recebem aviso antecipado.
3. O responsável configurado recebe:
   - um aviso no **sininho**, com a etapa e o link da ficha do contrato;
   - um **e-mail transacional**, com assunto claro, nome da etapa e botão para abrir o mesmo contrato.
4. Em prestação: Sabrina no Jurídico e Aline no Financeiro, preservando a configuração atual. Em compra: a pessoa escolhida para Compras, depois Aline e Sabrina.
5. Se o responsável for substituído ou a cadeia for reiniciada, somente o responsável atual da nova etapa/geração é avisado, sem duplicar o aviso anterior.
6. Rejeição, cancelamento, conclusão da cadeia ou etapa ainda bloqueada não geram aviso de “etapa pendente” para a próxima pessoa.
7. Não haverá toast para outras pessoas: o toast continua sendo apenas o retorno visual de quem executou uma ação.
8. Se o responsável estiver inativo, fora do workspace ou sem as permissões necessárias, o sistema não envia nem concede acesso; mantém o impedimento e o escalonamento já existentes.
9. Falha ou supressão do e-mail não desfaz aprovação, tarefa ou sininho. O resultado fica registrado para diagnóstico; nenhuma falha incerta é reenviada cegamente.

## Implementação

### 1. Responsável fixo de Compras

- Adicionar `purchasing_user_id` à configuração de encaminhamentos do workspace, de forma aditiva e sem alterar os responsáveis já salvos.
- Exibir **Responsável pela aprovação de Compras** na tela de encaminhamentos, usando o mesmo seletor de membros e o botão **Salvar encaminhamentos**.
- Validar no servidor membro ativo, workspace e permissões atuais; a seleção não concede permissões.
- Reutilizar `techcontracts.handoffs.manage.workspace` para administrar essa configuração, sem criar uma permissão equivalente desnecessária.

### 2. Uma regra direta para a etapa vigente

- Estender o encaminhamento durável existente para `approval_purchasing` e para a cadeia de compra, mantendo a ordem obrigatória e a geração ativa.
- Resolver o responsável por etapa na mesma fonte de configuração: Jurídico, Financeiro ou Compras.
- Criar ou atualizar a tarefa e o sininho somente para a etapa atual, com deduplicação por encaminhamento, geração, tentativa e destinatário.
- Preservar as regras de substituição, reinício, cancelamento, prazo e escalonamento; não reprocessar histórico concluído nem disparar uma varredura retroativa de e-mails.
- Cadeias já pendentes só são reconciliadas pela ação explícita de reprocessamento/geração de pendências existente, evitando uma leva inesperada de avisos antigos.

### 3. E-mail pelo serviço gerenciado

- Criar o modelo fixo `contract-approval-pending` em React Email, em PT-BR, com texto neutro, etapa, identificação do contrato e botão **Revisar contrato**.
- Enviar pelo helper gerenciado existente, no processamento servidor que concluir o encaminhamento da etapa; destinatário e modelo nunca virão do navegador.
- Montar o link com a origem canônica do app e `/contracts/<id>`, sem incluir valores, cláusulas, comentários privados ou dados desnecessários.
- Usar chave de idempotência derivada do encaminhamento/etapa, tentativa e destinatário.
- Registrar aceite, supressão ou falha no histórico do encaminhamento. Reprocessamento manual autorizado pode gerar uma nova tentativa explícita; falha de rede ou resultado incerto não terá rediscagem/reenvio automático.
- Reutilizar o ciclo atual de processamento; **sem nova tabela de e-mails, endpoint genérico de envio ou novo agendamento**.

## Permissões e privacidade

- Consultar/editar responsáveis: `techcontracts.handoffs.manage.workspace`, com membership ativo e negação explícita prevalecendo.
- Abrir o contrato e decidir: permissões atuais de `techcontracts.contracts` e `techcontracts.approvals`; o e-mail e o sininho não concedem acesso.
- O processamento interno usa identidade de serviço somente depois de validar workspace, etapa vigente, destinatário elegível e origem; não haverá rota pública nem destinatário arbitrário.
- Nenhum grant automático a cargos ou workspaces e nenhuma alteração nas regras de aprovação.

## Testes e validação

- **Postgres descartável:** sequência de prestação e compra; somente etapa vigente; Compras antes de Financeiro; deduplicação; reinício; substituição; rejeição/cancelamento; membro sem permissão, deny, outro workspace e inativo.
- **Servidor:** destinatário fixo, link canônico, idempotência, supressão, falha do provedor sem rollback da aprovação e ausência de reenvio após resultado incerto.
- **Interface:** seleção e salvamento do responsável de Compras, loading/error/disabled, leitura da configuração existente e textos acessíveis.
- **Playwright na prévia:** configurar um responsável descartável, iniciar uma cadeia de teste e conferir sininho/link sem aprovar contratos reais nem enviar mensagens a clientes. O envio externo será simulado nos testes; a prévia do modelo será conferida separadamente.
- Testes direcionados e gate de permissões durante a edição; `verify`, build e `perf:check` ao estabilizar o lote; acompanhar somente a CI automática existente depois do commit.

## Ajuda e registros obrigatórios

- Atualizar `docs/help/contracts/configurar-aprovadores-minuta.md` e `docs/help/contracts/iniciar-aprovacoes.md` com responsável de Compras, sininho, e-mail, ordem das etapas e comportamento de falhas; bump de versão e regeneração do catálogo oficial.
- Atualizar os contratos de permissão e os hashes dos arquivos afetados, incluindo a fronteira SQL e os cinco cenários obrigatórios de autorização.
- Registrar o comportamento na documentação de encaminhamentos/notificações, sem apresentar a regra como um Workflow configurável.

## Dependências e fora do escopo

- A pessoa responsável por Compras será escolhida pelo usuário na tela; nenhum nome será presumido.
- O serviço de e-mail já está configurado e ativo; não há credencial externa pendente.
- Não inclui WhatsApp, SMS, lembretes repetidos, resumo diário, mudança de prazos, alteração da cadeia obrigatória ou aprovação automática.
- Não inclui publicação nem envio de avisos retroativos em massa.
