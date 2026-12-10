# Preencher CNPJ das 100 empresas da primeira página

Porte M, estimativa de 2 a 3 h. Só dados (nenhuma mudança de tela, banco ou permissões). Nada será publicado.

## Situação atual (conferida no banco)
- A primeira página de Empresas do WK Technology (100 mais recentes por data de criação) tem 99 empresas sem CNPJ.
- Várias têm nome genérico ou estrangeiro (ex.: "Brightfield Inc", "Northline Inc", "Johnson Consulting", "AI Collaborator"). Essas provavelmente não têm CNPJ no Brasil.

## Como será feito
1. Ler as 99 empresas direto do banco (nome, razão social, site/domínio, cidade/UF).
2. Para cada uma, pesquisar na internet por nome + site + cidade e encontrar o CNPJ candidato.
3. Confirmar cada candidato numa consulta pública de CNPJ (BrasilAPI/Receita): CNPJ ativo e razão social ou nome fantasia batendo com o cadastro (e o domínio, quando houver).
4. Gravar só os CNPJs confirmados, um a um, sem mudar outros campos. Antes de gravar, guardar o estado anterior para poder desfazer.
5. Não gravar quando houver dúvida: nome genérico, mais de uma empresa possível, empresa estrangeira ou CNPJ inativo. Essas ficam numa lista para revisão manual.

## Regras de segurança
- Empresa que já tem CNPJ não é mexida.
- CNPJ que já existe em outra empresa do workspace não é gravado de novo (vai para revisão, como possível duplicidade).
- Não preencher razão social, endereço etc. a partir da consulta (só o CNPJ, como você pediu).

## Entrega
- CNPJs gravados direto no banco, sem planilhas.
- Resumo no chat: quantas foram preenchidas e quais ficaram sem CNPJ, com o motivo.
- Conferência na tela de Empresas, na coluna CNPJ.

## Detalhes técnicos
- Seleção: `companies` do workspace WK, `deleted_at is null`, `order by created_at desc limit 100`, `coalesce(cnpj,'') = ''`.
- Validação: dígito verificador + `brasilapi.com.br/api/cnpj/v1/{cnpj}` (situação ATIVA, comparação normalizada de nome).
- Gravação: `UPDATE companies SET cnpj = ... WHERE id = ... AND coalesce(cnpj,'') = ''` , com registro dos ids e valores anteriores em `access_audit_log` para poder desfazer.

## Ideias opcionais
- Em outra etapa, preencher também razão social, endereço e porte a partir da mesma consulta.
