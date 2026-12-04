# Vinculação automática Usuários ↔ Pessoas (TechPeople)

Porte M · estimativa 1h30–2h (análise + aplicação + testes + Ajuda).

## Situação atual (workspace WK, consultado agora)
- 216 membros sem pessoa associada; 154 pessoas sem conta.
- E-mail idêntico: 0 casos (pessoas usam e-mail pessoal, contas usam corporativo).
- Nome idêntico (sem acento/caixa): 67 pares. Nomes parecidos: ainda a medir na prévia.
- Nenhum par com conta ativa × pessoa desligada entre os candidatos atuais.

## Como funciona
1. Botão "Vincular automaticamente" em Configurações › Pessoas & Acesso › Membros, só para quem tem `techpeople.member_links.manage.workspace`.
2. Mostra o resultado esperado e, ao confirmar, aplica direto todos os pares de alta confiança:
   - Alta: e-mail igual (corporativo, pessoal ou secundário); nome completo igual e único dos dois lados.
   - Alta (nome parecido): similaridade de trigramas ≥ 0,85, mesmo primeiro e último nome, único dos dois lados — também vincula direto, por decisão do usuário.
   - Ambígua: mais de um candidato ou similaridade menor — não vincula; fica listada para revisão manual.
3. Aplicação em lote pelo vínculo oficial já existente (mesma rotina do campo "Pessoa associada"), com motivo registrado "vinculação automática – <critério>", histórico imutável e desfazer por lote.
4. Bloqueios preservados: conta ativa × pessoa desligada, pessoa já ligada a outra conta, conta já com pessoa. Esses itens aparecem na prévia como "Revisar" com o motivo.
5. Não concede acesso, não reativa contas, não altera cargos nem permissões.

## Detalhes técnicos
- Nova RPC `member_person_auto_link_preview(workspace)` (SECURITY DEFINER, workspace ativo + permissão manage, `pg_trgm` + `unaccent`), e `member_person_auto_link_apply(batch, ids[])` que chama a rotina de vínculo de 0516 item a item com CAS e registra o lote para reversão.
- Server functions finas em `src/lib/people/` via cliente do usuário (RLS).
- Testes: critérios de pareamento (único/ambíguo/bloqueado) e cinco cenários de permissão (permitido, sem chave, deny, outro workspace, inativo).
- Contrato em `permission-contracts.json`, artigo de Ajuda atualizado (bump de versão), regra no AGENTS.md.

## Decisão do usuário
- Nome igual e nome parecido (alta similaridade, candidato único) vinculam sem revisão individual; ambíguos nunca.
