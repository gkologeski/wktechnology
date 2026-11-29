---
module_key: crm
slug: gerenciar-propostas
title: Gerenciar propostas
summary: Criar propostas, preencher o escopo técnico de cada item e acompanhar a carteira comercial.
article_type: howto
route_pattern: /proposals
min_permission:
audience: internal
sort_order: 202
version: 10
is_published: true
---

# Gerenciar propostas

**Para que serve:** Cadastrar uma proposta e acompanhar a carteira comercial.
**Quem pode fazer:** Membros ativos com TechSales licenciado. As ações dependem das permissões de `techsales.proposals` e do acesso a cada registro.
**Onde fica:** Menu > TechSales > Propostas (`/proposals`).
**Antes de começar:** Para criar, tenha permissão de criação de propostas.

## Passo a passo

1. Clique em "Nova proposta".
2. Preencha "Título".
3. Se necessário, informe "Valor (BRL)".
4. Clique em "Criar".
5. Na área "Suas propostas", filtre por responsável e pelos campos "Status", "Valor (R$)", "Versão" ou "Empresa".
6. Alterne entre tabela e quadro para acompanhar os registros.
7. Abra uma proposta para editar seu conteúdo e preparar o envio.
8. Para encerrar uma proposta que não vai seguir, abra-a (ou use o menu ⋯ no Negócio) e clique em "Cancelar proposta". Ela fica como Cancelada, o histórico é mantido e o cliente não consegue mais aceitá-la pelo link. Propostas aceitas, recusadas ou expiradas não podem ser canceladas. Exige permissão de alteração de propostas.
9. Para ações em massa, selecione os registros e use apenas as ações liberadas para toda a seleção.
   ![Tela: Nova proposta com Título e Valor (BRL), seguida da lista com filtros](/help-media/crm/gerenciar-propostas.webp)

## Resultado esperado

A mensagem "Proposta criada" confirma o cadastro. A proposta fica disponível na carteira.

## Regras e limites

- O título é necessário para habilitar "Criar".
- O valor pode ficar sem preenchimento.
- Os status exibidos são "Rascunho", "Em revisão", "Aprovada", "Enviada", "Aceita", "Recusada", "Expirada" e "Cancelada".
- As ações em massa dependem das permissões dos registros selecionados.

## Erros comuns

- Se "Criar" estiver desabilitado, preencha "Título" e aguarde o processamento.
- Se uma ação em massa não estiver disponível, revise a seleção e as permissões.
- Falhas de criação ou exclusão mostram a mensagem devolvida pelo servidor.

## Relacionados

- [Editar e enviar uma proposta](/ajuda/crm/editar-enviar-proposta)
- [Gerenciar cotações e gerar propostas](/ajuda/crm/gerenciar-cotacoes)

## Salvar como rascunho

Em qualquer etapa do assistente, antes da última, clique em **Salvar rascunho** para gravar o que já foi preenchido. Informe o título e escolha uma empresa emissora ativa. As condições de pagamento podem ficar incompletas no rascunho; o botão final **Criar proposta**/**Salvar proposta** continua exigindo condições válidas. A proposta fica com a situação **Rascunho** e pode ser reaberta para edição.

## Empresa emissora (CNPJ)

Na primeira etapa do assistente, escolha em **Empresa emissora (CNPJ)** qual empresa do grupo emite a proposta. A lista mostra só as empresas ativas.

- Se o negócio ou a cotação já tiver uma empresa ativa, ela vem preenchida.
- Se a empresa de origem estiver inativa, o campo vem vazio com o aviso "A empresa do negócio está inativa. Escolha a empresa emissora." Não dá para avançar nem salvar rascunho sem escolher.
- A escolha vale só para a proposta. O negócio e a cotação mantêm a empresa original. O contrato gerado a partir da proposta usa a empresa escolhida.

## Escopo por item

O Comercial pode preencher o escopo na etapa **Conteúdo**, com a mesma permissão usada para criar ou editar a proposta. O preenchimento pelo Comercial não representa aprovação da Área Técnica.

1. Preencha os dados gerais: objetivo, resultado esperado, entregáveis, critérios de aceite, prazos, responsabilidades do cliente e exclusões.
2. Confira os itens trazidos da cotação ou do negócio. Cada item tem seu próprio escopo, mesmo quando dois itens representam o mesmo serviço.
3. Em cada item, confirme a família do serviço e a modalidade de contratação. Preencha os campos específicos e complemente as notas quando necessário.
4. Na **Prévia**, confira a seção de escopo formada pelas respostas dos itens atuais. Ela é incorporada ao documento ao preencher e salvar; não é necessário gerar texto para gravar as respostas. O conteúdo escrito manualmente e as condições comerciais são preservados em suas próprias seções.
5. Use **Salvar rascunho** para continuar depois. Ao reabrir uma proposta editável, confira os dados salvos e eventuais mudanças nos itens de origem.

| Serviço                       | Informações do escopo                                                                               |
| ----------------------------- | --------------------------------------------------------------------------------------------------- |
| Consultoria Técnica           | Metodologia, atividades e horas, participação do cliente.                                           |
| Fábrica de Software           | Funcionalidades, entregas e marcos, esforço e equipe, critérios de aceite e mudanças de escopo.     |
| Outsourcing de TI             | Perfil, senioridade, quantidade de profissionais, carga horária, modelo de atuação e substituição.  |
| Alocação de Squad             | Composição e papéis, dedicação e capacidade, rituais e continuidade ou substituição.                |
| Hunting de TI                 | Perfil e requisitos, etapas de seleção, prazos, participação do cliente e substituição.             |
| Engenharia de IA & Governança | Objetivo, dados e acessos, critérios de sucesso, segurança e governança, entregáveis e sustentação. |

Os tipos anteriores de suporte, implantação e serviço personalizado continuam disponíveis para compatibilidade. Confira a família sugerida antes de preencher; o nome do item pode ser diferente do nome da família.

### Origem e confidencialidade

- Alterar o escopo não altera quantidades, preços ou itens da cotação e do negócio. Para modificar esses itens, edite a origem e reabra a proposta.
- Quando um item sai da origem, suas respostas ficam preservadas no histórico interno do escopo. Esse histórico não integra o escopo ativo enviado ao cliente.
- O escopo da proposta de venda pertence à relação com o cliente. Ele não preenche nem compartilha automaticamente a proposta técnica de compra da prestadora. Horas, prazos e valores de compra podem ser diferentes dos de venda.

### Modelos de venda e de compra

O seletor **Modelo de proposta** do TechSales oferece modelos destinados ao cliente. Um modelo de compra, em que a WK é contratante da prestadora, fica no fluxo de compra do TechContracts. Consulte [Gerar proposta técnica de compra](/ajuda/contracts/gerar-proposta-tecnica-compra).

Se um rascunho antigo tiver um vínculo incompatível, o assistente preserva seu texto e layout para conferência. Escolha um modelo de venda ou use **Remover vínculo do modelo** antes de salvar. Retirar o vínculo mantém o conteúdo; revise as partes, o escopo e as condições antes do envio ao cliente.

- Confira o conteúdo antes de compartilhar. Não inclua custos da prestadora, margem interna ou informações comerciais da compra no documento do cliente.

## Solicitar apoio técnico durante a proposta

Na etapa **Conteúdo**, use **Solicitar apoio técnico** para encaminhar o escopo e os itens atuais ao gestor configurado. Descreva a informação necessária e informe os prazos de primeira resposta e entrega. A primeira resposta precisa estar no futuro e até o prazo de entrega.

Acompanhe o pedido em **Geral → Solicitações técnicas** ou pelo acesso **Escopo técnico** na ficha do negócio. O Comercial também pode concluir o escopo por conta própria; a autoria fica identificada como Comercial.

Quando houver uma resposta compatível, escolha **Usar resposta no rascunho** e confira a confirmação. O sistema verifica novamente o acesso, a versão e os itens da origem antes de aplicar. A ação substitui os campos do escopo no rascunho aberto; revise-os na etapa **Revisão** antes de salvar. Ela não envia a proposta nem altera um documento já selado.

Consulte [Acompanhar solicitações técnicas](/ajuda/core/acompanhar-solicitacoes-tecnicas) e [Responder o escopo técnico](/ajuda/core/responder-escopo-tecnico). As permissões de solicitação e resposta são próprias e não concedem acesso às condições comerciais da cliente ou da prestadora.
