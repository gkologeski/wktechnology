---
module_key: crm
slug: gerenciar-cotacoes
title: Gerenciar cotações e gerar propostas
summary: Consultar cotações e transformar os dados comerciais em proposta ou contrato.
article_type: howto
route_pattern: /settings/quotes
min_permission:
audience: internal
sort_order: 204
version: 7
is_published: true
---
# Gerenciar cotações e gerar propostas
**Para que serve:** Acompanhar cotações e reaproveitar seus dados para preparar propostas e contratos.
**Quem pode fazer:** Membros ativos com TechSales licenciado e acesso aos registros. Compartilhar exige `techsales.quote_share`; excluir exige exclusão em `techsales.quotes`. Gerar contrato exige `techcontracts.contracts.create.own` ou `techcontracts.contracts.create.workspace`.
**Onde fica:** Menu > TechSales > Cotações (`/settings/quotes`).
**Antes de começar:** Crie uma cotação na área "Cotações" de um negócio com itens de linha.

## Passo a passo

### Criar ou editar no negócio

1. Abra o negócio e, em "Cotações", clique em "Adicionar" ou em "Editar" nas ações de uma cotação existente.
2. Na etapa "Modelo & Identificação", confira o título e escolha a **Empresa prestadora (CNPJ WK)** entre as empresas ativas do workspace.
3. Clique em "Avançar" para gravar a identificação. Confira os itens de linha e avance até "Condições de pagamento".
4. Defina a entrada e o saldo. Clique em "Avançar" para gravar as condições ou em "Salvar rascunho" para gravar e fechar.
5. Ao reabrir a cotação, confira o CNPJ escolhido e as condições de pagamento salvas. Eles permanecem preenchidos para continuar a edição.

### Consultar e gerar documentos

1. Consulte "Total emitidas", "Aceitas" e "Valor aceito".
2. Localize a cotação pelo título ou número e confira status, valor e visualizações.
3. Clique em "Gerar proposta" para abrir o assistente de proposta.
4. Revise "Título *", "Responsável", "Validade" e as "Condições de pagamento" que vieram da cotação.
5. Confira os itens e ajuste "Valor total da proposta", se necessário.
6. Revise o modelo e o conteúdo nas etapas seguintes. Clique em "Criar proposta".
7. Abra a proposta criada para revisar, solicitar aprovação, compartilhar ou enviar.
8. Para gerar um contrato direto da cotação, use a ação de geração de contrato. A mesma ação existe no detalhe da proposta.
9. Para compartilhar a cotação, use os ícones de abrir ou copiar o link.
10. Para excluir, clique no ícone de lixeira e confirme "Excluir esta cotação?".
![Tela: cotação na lista com Gerar proposta, geração de contrato e ícones de compartilhamento](/help-media/crm/gerenciar-cotacoes.webp)

## Resultado esperado
A cotação reabre com a empresa prestadora e as condições de pagamento salvas. A proposta reaproveita os vínculos e dados comerciais da cotação. O contrato é criado ou o registro já existente é reutilizado.

## Regras e limites
- O fluxo permite Cotação → Proposta → Contrato e também Cotação → Contrato.
- Para "Publicar e enviar", a cotação usa o contato principal do negócio (ou o contato já salvo na cotação). Se o negócio ainda não tiver contato principal e houver exatamente um contato associado, ele é usado automaticamente; quando houver vários contatos sem principal, o assistente pede a escolha manual do destinatário.
- Quando o primeiro contato é associado a um negócio sem contato principal, ele passa a ser definido automaticamente como principal.
- Se o perfil do usuário tiver regra de campo mascarando ou ocultando o e-mail de contatos, o assistente informa que o e-mail está oculto pela permissão em vez de indicar ausência de cadastro.
- Ao criar ou editar uma cotação no negócio, é possível escolher a **Empresa prestadora (CNPJ WK)** ativa do workspace. Depois que a cotação é aceita pelo cliente, a empresa prestadora fica bloqueada para edição.
- Ao reabrir, a cotação mantém o CNPJ escolhido e as condições de pagamento já gravadas. As sugestões iniciais de pagamento só são usadas quando ainda não há condições salvas.
- A proposta reaproveita empresa, contato, negócio, moeda, valor, validade e responsável, salvo ajustes feitos no assistente.
- Se já existir proposta não cancelada para a cotação, ela é reutilizada. Se houver somente propostas canceladas, "Gerar proposta" abre um novo rascunho e preserva o histórico das anteriores. O contrato também evita duplicação para a mesma origem.
- A escolha automática do modelo de contrato considera os serviços do catálogo, priorizando modelos publicados e padrão elegíveis.
- O assistente de proposta não altera os itens da cotação.
- No negócio, o menu "Ações" da cotação oferece "Copiar link" e "Baixar PDF" fora do status de rascunho. A lista geral não tem botão próprio de PDF.
- Status: "Rascunho", "Publicada", "Enviada", "Aceita", "Recusada" e "Expirada".
- "Valor aceito" soma as cotações aceitas e é exibido em BRL; confira a moeda de cada cotação.

## Erros comuns
- "Nenhuma cotação. Crie a partir da aba "Cotações" em um negócio.": abra o negócio e crie a cotação.
- "Cotação não encontrada": confira a origem e seu acesso.
- "Proposta não encontrada": confira a proposta usada como origem do contrato.
- "Informe o título.": preencha o título no assistente.
- Se o CNPJ desejado não aparecer, confira se a empresa está ativa no workspace atual com uma pessoa autorizada a manter esse cadastro.
- "Cotação aceita não pode ter a empresa prestadora alterada.": o aceite do cliente bloqueia a troca do CNPJ.
- "Não foi possível carregar os dados.": clique em "Tentar novamente".

## Relacionados
- [Atualizar um negócio](/ajuda/crm/atualizar-negocio)
- [Editar e enviar uma proposta](/ajuda/crm/editar-enviar-proposta)
- [Definir as condições de pagamento da cotação](/ajuda/crm/definir-condicoes-de-pagamento)
