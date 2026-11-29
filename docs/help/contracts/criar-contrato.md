---
module_key: contracts
slug: criar-contrato
title: Criar contrato em branco pelo assistente
summary: Criar contrato em branco pelo assistente no TechContracts, com as regras e limites disponíveis no sistema.
article_type: howto
route_pattern: /contracts
min_permission:
audience: internal
sort_order: 21
version: 3
is_published: true
---
# Criar contrato em branco pelo assistente
**Para que serve:** Criar contrato em branco pelo assistente.
**Quem pode fazer:** Criação de techcontracts.contracts e acesso às origens utilizadas.
**Onde fica:** TechContracts > Contratos (/contracts).
**Antes de começar:** Escolher contratante, contraparte e condições do contrato.

## Passo a passo
1. Clique em "Novo contrato".
2. Em "Origem", escolha "Em branco".
3. Em "Tipo", escolha o tipo do contrato.
4. Em "Dados", preencha o título e os campos disponibilizados.
5. Em "Serviços", com negócio vinculado, revise "Copiar serviços do negócio para o contrato" e os itens. Sem negócio, associe serviços pela ficha depois.
6. Em "Revisão", confira os dados e conclua a criação.
![Tela: Criar contrato em branco pelo assistente, sem dados pessoais reais](/help-media/contracts/criar-contrato.webp)

## Resultado esperado
"Contrato criado." e abertura da ficha.

## Regras e limites
- Etapas: Origem, Tipo, Dados, Serviços, Revisão. No assistente manual, a criação ocorre no último passo.
- Título é obrigatório.
- A cópia de serviços é desabilitada em contratos de compra.
- Padrões do workspace ajudam no preenchimento, mas não substituem revisão.

## Erros comuns
"Informe um título.": preencha o título.
"Não foi possível carregar todas as origens.": confira a disponibilidade das origens; não presuma que todos os modelos foram carregados.

## Relacionados
- [Converter origem comercial](/ajuda/contracts/criar-da-origem-comercial)
- [Associar serviço](/ajuda/contracts/associar-servico)

## Contrato de venda sem proposta ou minuta

O assistente permite criar o contrato de venda sem os documentos anteriores com `techcontracts.contracts.create_without_origin.workspace`, além das permissões normais de criação e leitura. Preencha **Motivo da criação sem proposta e minuta**, com pelo menos 10 caracteres. O registro de origem, motivo, autor e data aparece em **Histórico** e não integra o documento externo. O contrato nasce em preparação e mantém suas aprovações, aceite e assinaturas.

Na ficha do negócio, a mesma operação fica em **Contratação → Abrir jornada e documentos → Começar por outra etapa**. A venda fica separada da compra: não são copiados para a prestadora negócio, cotação, proposta, itens ou condições do cliente. Aditivos, contratos de compra e regularização de legados mantêm seus fluxos próprios.
