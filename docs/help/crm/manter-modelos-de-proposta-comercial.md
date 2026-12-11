---
module_key: crm
slug: manter-modelos-de-proposta-comercial
title: Manter modelos de proposta comercial
summary: Manter modelos de proposta comercial.
article_type: howto
route_pattern: /settings/proposal-templates
min_permission: techsales.proposal_templates.view.workspace
audience: internal
sort_order: 158
version: 15
is_published: true
---

# Manter modelos de proposta comercial

**Para que serve:** Manter modelos de proposta comercial, no contexto da tela `/settings/proposal-templates`.

**Quem pode fazer:** Membro ativo do workspace, com as permissões efetivas da tela e da ação. O gate de rota referencia `techsales.proposal_templates`.

**Onde fica:** Configurações ou navegação do workspace > `/settings/proposal-templates`.

**Antes de começar:** Confirme o workspace e o contexto corretos. Tenha autorização para a operação, e não apenas para consultar a tela.

## Passo a passo

1. Abra /settings/proposal-templates.
2. Use o menu de ações (`⋯`) em cada modelo da lista para **Editar**, **Duplicar** ou **Excluir**. Para criar, escolha **Novo modelo visual** e a base **Fábrica de Software**, **Outsourcing**, **Squad**, **Hunting**, **IA/Governança**, **Consultoria** ou **Layout editorial atual**; **Novo em texto** abre o formato de texto rico.
3. Ao **Duplicar**, o sistema cria uma cópia com o mesmo conteúdo, descrição, serviços do catálogo e modelo de contrato vinculado, nomeada como `<nome> (cópia)` (ou `(cópia 2)` se já existir), e abre a cópia pronta para edição.
4. Revise Nome, Descrição, serviços vinculados e Conteúdo no editor e clique em **Salvar**. Se tentar trocar de modelo com alterações não salvas, confirme se deseja descartá-las.
5. Para **Excluir**, confirme no diálogo exibido (na lista ou no rodapé do editor). Propostas já criadas não são afetadas.

## Modelos visuais em páginas

Além do formato em **Texto rico**, é possível criar modelos **Visual (páginas)** em formato A4 (retrato ou paisagem) com múltiplos quadros e páginas:

- **Painel esquerdo:** aplique um modelo pronto como ponto de partida — **Proposta Editorial (5 págs.)** ou **Consultoria (6 págs.)** —, adicione formas, cartões comerciais, ícones, tipografia, campos dinâmicos (`{{company.name}}`, `{{company.logo}}`, `{{provider.logo}}`, `{{counterparty.name}}`, `{{signer.full_name}}`, `{{total}}`, `{{valid_until}}`, etc.), configure o **Kit da Marca** (cores, fontes e empresa prestadora) ou envie imagens privadas (PNG, JPG, WebP, GIF ou SVG até 5 MB). Em elementos de imagem, você pode vincular a origem dinâmica ao **Logo da empresa cliente** (puxado do cadastro de **Empresas**) ou ao **Logo da prestadora**.
- **Canvas e Página Mestre:** arraste, redimensione, gire, alinhe com guias magnéticas, dê duplo clique nos textos para editar inline, controle camadas/grupos e edite a **Página mestre** para repetir cabeçalho, rodapé e numeração automática (`{{page.number_padded}}`) nas páginas internas.
- **Investimento e desconto:** selecione a tabela vinculada aos itens e marque **Mostrar desconto e total dos itens**. Ela passa a mostrar cobrança, desconto em dinheiro (com percentual equivalente) e total de cada serviço, com páginas de continuação. No cartão de investimento, marque **Mostrar subtotal e desconto acima do total**; sem desconto, essa linha não aparece. Os campos `{{subtotal}}` e `{{discount_total}}` também estão disponíveis. Use `{{page.number_padded}}` na etiqueta de investimento para acompanhar as páginas do escopo. Alterar o modelo não altera uma proposta já enviada ou assinada; prepare uma nova versão pelo assistente.
- **Blocos dinâmicos:** tabelas vinculadas aos itens da proposta e cartões repetíveis por serviço preenchem automaticamente os dados reais da cotação/proposta.
- **Pré-visualização e saída única:** clique em **Pré-visualizar** para testar com uma proposta real do workspace. A renderização é a mesma na ficha interna, no link público `/proposal/<token>` e no PDF.
- **Compatibilidade:** modelos antigos em texto rico continuam funcionando sem alterações obrigatórias.

## Bases visuais de Fábrica de Software e Outsourcing

As bases de venda seguem o mesmo padrão editorial de seis páginas da Consultoria. A criação preenche o nome, a descrição, as cores e o logo do workspace. O logo efetivo da emissora e o da empresa cliente seguem o contexto da proposta. O conteúdo concreto de cada serviço vem de **Escopo por item**, sem copiar dados da prestadora ou de um contrato de compra.

1. Escolha **Novo modelo visual → Fábrica de Software** ou **Outsourcing**.
2. Confira **Nome**, **Descrição** e **Serviços do catálogo**. Havendo um único serviço com o nome correspondente, ele já vem marcado. Se não houver correspondência única, escolha o serviço explicitamente; o sistema não decide entre cadastros duplicados.
3. Confira o **Kit da Marca**, o conteúdo e a **Pré-visualização**. Em Fábrica, revise funcionalidades, entregas, marcos, esforço, prazos, aceite e mudanças de escopo. Em Outsourcing, revise perfis, senioridade, quantidade, carga horária, atuação e substituição no escopo do item.
4. Clique em **Salvar modelo**. Abrir uma base não grava nem altera um modelo existente. Salvar cria um cadastro separado; não muda a Consultoria, os modelos de compra ou propostas já emitidas.
5. Ao criar uma proposta a partir da cotação ou do negócio, confira o modelo sugerido. Para a mesma cobertura de serviços, o assistente prefere o visual válido e específico. Uma seleção já feita e um conteúdo já editado são preservados; trocar o conteúdo exige confirmação.

Os valores, as quantidades e as condições comerciais são os negociados na própria venda. As bases não impõem carga horária, SLA, garantia, preço ou aceite por silêncio. O escopo técnico por item gera suas próprias páginas. Em modelos visuais, as páginas marcadas como texto padrão substituível são trocadas, no mesmo lugar, pelas perguntas e respostas do escopo da proposta, mantendo fontes, cores e etiquetas do modelo; sem respostas, o texto padrão continua aparecendo. A tabela de investimento das novas bases usa páginas de continuação quando necessário; conteúdo que ultrapasse os limites suportados deve ser reduzido ou reorganizado, nunca enviado com linhas ocultas.

Se a identidade do workspace ou o catálogo não carregar, use **Tentar novamente** e aguarde a consulta. Trocar de workspace ou usuário descarta o rascunho local e exige carregar o contexto correto antes de salvar.

Estas bases são de **venda ao cliente**. Para uma proposta técnica de contratação da prestadora, use [Gerar proposta técnica de compra](/ajuda/contracts/gerar-proposta-tecnica-compra) no contrato de compra. O vínculo interno entre compra e venda não compartilha preços, custos, margens ou documentos entre as partes.

## Bases visuais de Squad, Hunting e IA/Governança

Em **Novo modelo visual**, escolha a base do serviço. Cada base tem seis páginas editáveis, usa a identidade do workspace e mantém o escopo concreto por item da proposta:

- **Squad:** composição e papéis, dedicação e capacidade, ritos de acompanhamento, responsabilidades e continuidade da equipe.
- **Hunting:** perfil e requisitos, etapas e critérios da seleção, participação e devolutivas do cliente e eventual reposição conforme as condições expressamente negociadas.
- **IA/Governança:** objetivo e caso de uso, dados e acessos necessários, limites, avaliação e critérios de sucesso, segurança e governança, entregáveis e sustentação.

Confira os serviços vinculados antes de salvar. O vínculo automático só ocorre quando existe um único cadastro com o nome correspondente. Sem correspondência única, selecione o serviço explicitamente. A sugestão de modelo na proposta usa esses vínculos reais; uma cotação antiga com apenas o nome do serviço pode exigir a escolha manual.

O conteúdo editorial orienta o preenchimento e não fixa quantidade, capacidade, prazo, SLA, valor, percentual de honorários, garantia de contratação ou reposição. Registre as condições específicas na própria venda e confira o escopo e a prévia antes de enviar. Propostas com vários serviços mantêm os itens e escopos independentes. Estas bases não carregam documentos, custos ou condições da compra da prestadora; os modelos de compra e os documentos já emitidos permanecem separados.
## Resultado esperado

A tela apresenta o resultado da consulta ou da ação descrita. Confira a confirmação e o estado exibidos; uma configuração gravada não prova execução no provedor externo.

## Regras e limites

O logo enviado no cadastro de **Empresas** tem prioridade sobre a imagem automática do domínio. Documentos aceitam HTTPS e imagens incorporadas PNG, JPG ou WebP válidas de até 2 MB. SVG enviado no cadastro é convertido em WebP, não incorporado diretamente. Novos envios no cadastro mantêm até 512 px, preservando proporção, sem ampliar imagens menores, e continuam limitados a arquivos de 1 MB. Um logo antigo comprimido não recupera detalhes automaticamente: envie novamente o original em alta resolução para melhorar a nitidez na proposta e no PDF.

Modelos de proposta são próprios e podem se vincular ao catálogo de serviços; não são cláusulas de contrato. Edição do documento final da proposta ocorre pelo ProposalWizard. As ações respeitam as permissões efetivas do cargo em `techsales.proposal_templates` (`update` para editar, `create` para criar ou duplicar e `delete` para excluir) no workspace ativo.

## Erros comuns

- Se houver acesso negado, confira membership ativo, workspace e permissões da ação; não tente contornar por URL direta.
- Se o link ou registro estiver indisponível, retorne à origem para verificar o contexto; não altere tokens para procurar outros registros.
- Em falha de gravação ou integração, verifique a mensagem antes de repetir. Não compartilhe senha, token ou dados pessoais em chamados.

## Relacionados

- [Visão geral do Core](/ajuda/core/visao-geral)
- [Permissões do Core](/ajuda/core/permissoes)
- Módulo responsável: `crm`; consulte os artigos desse módulo em `/ajuda/crm`.

![Tela: capturar /settings/proposal-templates com dados fictícios, ocultando tokens, segredos e dados pessoais](/help-media/crm/manter-modelos-de-proposta-comercial.webp)

## Variáveis de condições comerciais

Além das variáveis da lista, os modelos aceitam: `{{company.logo}}` (logo da empresa cliente cadastrada em **Empresas**, seguindo logo manual → domínio → oculto), `{{provider.logo}}` (logo da empresa prestadora selecionada, com fallback para o workspace), `{{company_legal_name}}` (razão social), `{{company_cnpj}}`, `{{payment_method}}`, `{{installments_count}}`, `{{installments_due_day}}`, `{{installment_value}}`, `{{validity_days}}`, `{{counterparty.name}}` (empresa cliente), `{{signer.full_name}}`, `{{signer.cpf}}`, `{{signer.email}}` (signatário legal único da empresa ou, na falta, o contato da proposta) e `{{{terms_block}}}` (seção "Condições comerciais" completa, atualizada automaticamente no assistente). Os modelos oficiais já trazem `{{{terms_block}}}` antes da validade. Quando a empresa não tem logo cadastrado, a imagem é omitida no texto rico e fica como espaço vazio discreto no editor visual.

## Tabela de itens no final

A tabela de itens (Item | Cobrança) e o Total aparecem sempre no final do documento da proposta, na seção "Investimento", na tela, no link público e no PDF. Não é preciso colocar `{{{items_table}}}` no modelo; se o texto já trouxer a tabela, ela não é repetida no final.

## Modelo para contratação de fornecedora

O cadastro é reutilizável: salvar um modelo não cria uma Proposta Comercial nem um contrato. No campo **Modelo de contrato vinculado**, escolha um modelo publicado do mesmo workspace. A opção mostra o papel da WK: **contratante (compra)** ou **contratada (venda)**. A seleção exige acesso ao modelo de contrato. O vínculo identifica o modelo jurídico; não é número de um contrato assinado e não dispensa revisão jurídica ou assinatura.

No modelo de compra, `{{company.name}}`, `{{company_legal_name}}`, `{{company_cnpj}}` e `{{contact.name}}` identificam a fornecedora vinculada ao negócio. `{{contracting.name}}` e `{{contracting.cnpj}}` identificam a pessoa jurídica da WK selecionada no assistente. Confira a empresa antes de aplicar o modelo. Endereços, escopo, horas de referência, critérios, marcos e dados de um contrato efetivamente assinado continuam sujeitos ao preenchimento e à revisão por projeto. Não confunda o modelo jurídico vinculado com um contrato já celebrado.

O modelo **Fábrica de Software — contratação de fornecedora** prevê preço fechado por entrega, implantação pela WK, aceite expresso da WK, pagamento em dez dias úteis após aceite e nota fiscal válida e garantia de noventa dias. O cadastro do modelo não ativa serviços nem gera contas a receber ou a pagar.
