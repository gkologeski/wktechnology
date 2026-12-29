---
module_key: crm
slug: editar-enviar-proposta
title: Editar e enviar uma proposta
summary: Revisar o escopo por item e as condições comerciais, solicitar aprovação e disponibilizar link público e PDF.
article_type: howto
route_pattern: /proposals/$id
min_permission:
audience: internal
sort_order: 203
version: 15
is_published: true
---

# Editar e enviar uma proposta

**Para que serve:** Preparar o documento comercial, registrar a aprovação interna e disponibilizar a proposta ao cliente.
**Quem pode fazer:** Membros ativos com acesso à proposta. Editar exige atualização em `techsales.proposals`. Compartilhar e baixar PDF exigem `techsales.proposal_share`; enviar exige `techsales.proposal_send`.
**Onde fica:** Menu > TechSales > Propostas > Proposta (`/proposals/$id`).
**Antes de começar:** Confira o status e se a proposta está marcada como "Travada".

## Passo a passo

1. Clique em "Editar" para abrir o assistente, quando a proposta não estiver travada.
2. Revise "Título \*", "Responsável" e "Validade".
3. Confira os itens e o campo "Valor total da proposta".
4. Revise o modelo e o conteúdo. Na etapa **Revisão**, propostas com modelo visual exibem a pré-visualização das páginas renderizadas com os dados reais e oferecem **Ver em tela cheia**; modelos em texto rico mostram o texto formatado. Avance pelas etapas e clique em "Salvar proposta".
5. Para revisão interna de um rascunho, clique em "Enviar para aprovação".
6. Escolha "Revisor", preencha "Comentário" se necessário e clique em "Enviar para revisão".
7. Para enviar ao cliente, clique em "Enviar ao cliente aprovar por e-mail": confira o remetente (sua conta conectada), o destinatário (preenchido com o contato da proposta e editável), Cc, assunto e mensagem, e clique em "Enviar". O sistema valida e sela a versão antes do envio; o e-mail leva o botão "Ver e aprovar proposta".
   Alternativa: clique em "Copiar link para cliente aprovar" para selar a proposta e copiar o link (por exemplo, para WhatsApp).
8. Use "Copiar link" para compartilhar o endereço público ou "Baixar PDF" para obter o documento.
   ![Tela: proposta com status, versão, Editar, Copiar link, Baixar PDF e Enviar ao cliente](/help-media/crm/editar-enviar-proposta.webp)

## Resultado esperado

A edição atualiza a proposta. A solicitação de revisão mostra "Aprovação solicitada.". O envio mostra "Proposta enviada e selada.". A cópia mostra "Link copiado.".

## Regras e limites

- "Editar" não aparece para uma proposta travada.
- A solicitação de aprovação fica disponível para rascunhos não travados.
- O revisor precisa de permissão de aprovação. Você não pode aprovar a própria solicitação.
- "Enviar ao cliente aprovar por e-mail" e "Copiar link para cliente aprovar" aparecem para propostas em rascunho ou aprovadas, conforme a permissão `techsales.proposal_send`. O sistema confere as permissões, as aprovações e o escopo técnico e sela a proposta antes de chamar sua conta de e-mail conectada. Se a validação falhar, o e-mail não é enviado. Se o transporte falhar depois do selo, a proposta continua selada: tente enviar o convite novamente, sem reabrir ou alterar a versão. A confirmação de e-mail é independente do estado da proposta; selo não significa entrega da mensagem, aceite ou assinatura. Sem conta conectada, a janela oferece o atalho para conectar.
- O cliente só consegue aprovar ou recusar pelo link depois que a proposta estiver "Enviada".
- A validade inclui todo o dia escolhido, até 23:59 no horário de São Paulo. A proposta só fica expirada no dia seguinte; uma validade anterior exige editar a data antes do envio.
- Os itens não são alterados no assistente. Edite a cotação ou os itens de linha do negócio de origem.
- Alterar o conteúdo ou o escopo de uma proposta editável gera uma nova versão em rascunho. Uma aprovação da versão anterior não aprova a nova versão.
- O seletor de modelos do TechSales oferece modelos de venda ao cliente. Modelos de compra, em que a WK contrata a prestadora, são utilizados no contrato de compra no TechContracts.
- Se um rascunho antigo estiver vinculado a um modelo de compra, escolha um modelo de venda ou use **Remover vínculo do modelo**. O texto e o layout atuais são mantidos; confira as partes e as condições antes de salvar ou enviar.
- Compartilhe o link público e o PDF apenas com os destinatários pretendidos.

## Erros comuns

- "Informe o título.": preencha "Título \*".
- "Não foi possível carregar a proposta.": clique em "Tentar novamente".
- "A origem não tem itens de linha.": confira a cotação ou o negócio de origem.
- "A proposta mudou desde a abertura. Reabra o assistente antes de salvar.": feche e reabra a proposta para conferir a versão atual antes de tentar novamente.
- Se "Enviar para revisão" estiver desabilitado, selecione um revisor.

## Relacionados

- [Gerenciar propostas](/ajuda/crm/gerenciar-propostas)
- [Gerenciar cotações e gerar propostas](/ajuda/crm/gerenciar-cotacoes)
- [Gerar proposta técnica de compra](/ajuda/contracts/gerar-proposta-tecnica-compra)

## Condições para o contrato

No passo **Dados** informe **Parcelas** e **Dia de vencimento** (obrigatórios para salvar a proposta, pois são usados no contrato) e **Vigência do contrato (dias)** — a vigência vem com 90 dias por padrão. Esses campos só ficam editáveis para quem pode alterar propostas. Ao gerar o contrato a partir da proposta aceita, eles são copiados automaticamente.

## Forma de pagamento e Condições comerciais

Além de parcelas, vencimento e vigência, informe **Forma de pagamento** (PIX, TED, Boleto bancário, Transferência bancária ou Outro) e, se quiser, **Observação do pagamento**. O texto da proposta ganha a seção **Condições comerciais**, atualizada sozinha sempre que você muda esses campos, com o valor de cada parcela. Na **Revisão**, um aviso mostra condições vazias e trechos "[Escreva aqui ...]" ainda não preenchidos (o aviso não impede salvar). A forma de pagamento também é copiada para o contrato.

## Conferir o escopo antes do envio

Para Fábrica de Software, Outsourcing, Squad, Hunting e IA/Governança, há bases visuais próprias em **Configurações → Modelos de proposta → Novo modelo visual**. Vincule cada modelo ao serviço do catálogo e salve-o antes de usá-lo. Na preparação de uma proposta vazia, a sugestão considera a cobertura de serviços, a especificidade e o formato visual válido; propostas já preenchidas mantêm o conteúdo e a seleção anteriores. Sem vínculo do item ao catálogo, escolha o modelo manualmente. Consulte [Manter modelos de proposta comercial](/ajuda/crm/manter-modelos-de-proposta-comercial).

1. Na etapa **Conteúdo**, abra **Escopo por item** e confira os dados gerais e o escopo de cada item. As famílias de Consultoria Técnica, Fábrica de Software, Outsourcing de TI, Alocação de Squad, Hunting de TI e Engenharia de IA & Governança têm campos próprios. Consulte [Escopo por item](/ajuda/crm/gerenciar-propostas#escopo-por-item) para saber o que preencher.
2. Se os itens da cotação ou do negócio mudaram, revise os itens atuais e suas respostas. Os itens removidos ficam no histórico interno e não compõem o escopo ativo do documento.
3. Na **Prévia**, confira os entregáveis, quantidades, horas, prazos e critérios de aceite. As respostas compõem uma seção própria do documento, sem substituir o conteúdo escrito manualmente. Revise também as condições comerciais na seção própria.
4. Na etapa **Revisão**, confira o texto ou a prévia visual que será enviada ao cliente e salve a proposta. Editar o escopo exige atualização em `techsales.proposals`; preencher os dados pelo Comercial não equivale a aprovação da Área Técnica.
5. Envie pelo fluxo já existente, conforme suas permissões. Depois do envio e do selo, o documento enviado fica preservado, inclusive seu escopo técnico. Mudanças posteriores na cotação ou no negócio não alteram essa versão.

O documento do cliente deve conter apenas as condições de venda. A proposta técnica de compra, preparada no contrato da prestadora, mantém escopo, horas, prazos e condições próprios. Associar compra e venda internamente não compartilha documentos nem autoriza mostrar informações comerciais de uma parte à outra.

## Solicitar apoio técnico durante a proposta

Na etapa **Conteúdo**, use **Solicitar apoio técnico** para encaminhar o escopo e os itens atuais ao gestor configurado. Descreva a informação necessária e informe os prazos de primeira resposta e entrega. A primeira resposta precisa estar no futuro e até o prazo de entrega.

Acompanhe o pedido em **Geral → Solicitações técnicas** ou pelo acesso **Escopo técnico** na ficha do negócio. O Comercial também pode concluir o escopo por conta própria; a autoria fica identificada como Comercial.

Quando houver uma resposta compatível, escolha **Usar resposta no rascunho** e confira a confirmação. O sistema verifica novamente o acesso, a versão e os itens da origem antes de aplicar. A ação substitui os campos do escopo no rascunho aberto; revise-os na etapa **Revisão** antes de salvar. Ela não envia a proposta nem altera um documento já selado.

Consulte [Acompanhar solicitações técnicas](/ajuda/core/acompanhar-solicitacoes-tecnicas) e [Responder o escopo técnico](/ajuda/core/responder-escopo-tecnico). As permissões de solicitação e resposta são próprias e não concedem acesso às condições comerciais da cliente ou da prestadora.

## Autoria e nova revisão do escopo

No assistente, confira o quadro **Autoria e revisão do escopo**. Ao utilizar uma resposta, o servidor verifica a solicitação, a versão, a origem e os itens antes de registrar a contribuição. Selecionar uma resposta em memória ainda não grava essa autoria: é necessário salvar a proposta. O preenchimento assumido pelo Comercial não declara validação técnica. Documentos anteriores sem registro de autoria são identificados como autoria ainda não registrada; o sistema não inventa quem preencheu esses dados.

- Ajustes no título, no texto comercial, no layout e nos preços seguem as aprovações comerciais já existentes. Eles não equivalem a uma nova resposta técnica.
- Alterar campos estruturados do escopo, serviços, quantidades, horas, unidades, modalidade, entregáveis, prazos ou critérios de aceite pode exigir **nova revisão técnica**. Como esses campos contêm texto livre, o sistema não presume que uma alteração neles seja apenas de redação.
- O rascunho pode ser salvo enquanto a revisão está pendente. Confira os campos indicados, solicite a nova revisão e informe os prazos desta demanda. O pedido anterior e sua resposta permanecem no histórico.
- Depois da nova resposta, use-a no rascunho correspondente, confira o conteúdo e salve novamente.
- Quando autorizado, o Comercial pode escolher **Concluir este escopo pelo Comercial**, registrar o motivo e salvar. Essa decisão assume a autoria comercial das alterações; não atribui aprovação à Área Técnica.

Uma proposta com revisão técnica pendente não pode ser enviada como se o escopo atual já tivesse sido concluído: utilize a nova resposta ou registre a conclusão comercial permitida. A autorização é conferida novamente no servidor. A autoria e os vínculos das solicitações são registros internos e não integram o documento do cliente ou da prestadora. Propostas já enviadas e seladas permanecem preservadas; este fluxo não as reabre automaticamente.

## Repetir um convite por e-mail

Uma proposta já enviada e selada pode receber um novo convite por e-mail, se você ainda tiver permissão de envio sobre ela. Essa ação reutiliza a versão e o link existentes e não gera novo aceite, nova assinatura ou nova versão. Propostas aceitas ou recusadas não usam essa retentativa.

Se o sistema não conseguir confirmar o resultado do transporte, siga o estado exibido na janela e consulte o histórico antes de repetir. Não crie novas tentativas automáticas para uma entrega de resultado incerto.

## Proposta sem cotação

Na jornada do negócio, use **Começar por outra etapa → Proposta sem cotação**. Também é possível criar pela listagem de propostas. Além da criação normal, é necessária `techsales.proposals.create_without_quote.workspace`. Informe o motivo com pelo menos 10 caracteres e continue no assistente. Na ficha, o registro **Entrada avulsa registrada** guarda motivo, autor e data apenas para consulta interna.

Uma proposta iniciada sem cotação segue normalmente a revisão, o envio e o aceite do cliente. A cotação aparece como **Não utilizada**, sem aprovação presumida. Editar uma proposta histórica sem cotação não exige inventar uma origem ou justificativa antiga. O motivo não vai para o escopo, o PDF nem o link público.

## Combinar escopo por item e documentos técnicos

1. Em **Conteúdo**, descreva o escopo por item. Em **Documentos técnicos da proposta**, escolha arquivos DOCX, XLSX ou PDF destinados ao cliente. Use até oito arquivos com nomes distintos, somando até 6 MB. Confira comentários, revisões, abas ocultas e dados internos antes de anexar.
2. Para substituir um arquivo, remova a versão anterior e selecione a nova. Em **Revisão**, baixe os documentos pelo nome e confira o conjunto antes de salvar. Alterações no conjunto geram uma nova versão do rascunho.
3. Envie o link da proposta. Os arquivos são baixados separadamente na página do cliente. O PDF comercial isolado não contém os arquivos. O botão de aceite da versão abrange a proposta e todos os documentos listados.
4. Após o aceite, vincule a proposta ao contrato de venda pelo fluxo habitual. Em **Anexos do contrato**, quem tem acesso ao contrato e à proposta pode consultar os arquivos da versão aceita. O vínculo não envia documentos a fornecedores nem inclui arquivos automaticamente em pacotes de assinatura externos.
