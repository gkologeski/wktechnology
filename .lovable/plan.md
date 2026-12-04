# Vinculação automática Usuários ↔ Pessoas (execução direta, sem tela)

Porte P · estimativa 30–45 min. Sem botão, sem tela nova, sem mudança de código do app.

## Situação atual (workspace WK)
- 216 usuários sem pessoa; 154 pessoas sem usuário.
- E-mail igual: 0 casos. Nome idêntico: 67 pares. Nomes parecidos: medidos na etapa 1.

## Etapas
1. Levantamento somente leitura dos pares, nesta ordem de critério:
   - e-mail igual (qualquer e-mail da pessoa × e-mail da conta);
   - nome completo igual (sem acento/caixa);
   - nome parecido: similaridade ≥ 0,85 com mesmo primeiro e último nome.
   Só entra par único nos dois lados (um usuário ↔ uma pessoa).
2. Fora do lote, listados para você: pares ambíguos, conta ativa × pessoa desligada, pessoa ou conta já vinculada.
3. Backup privado dos valores atuais e aplicação pela rotina oficial de vínculo (a mesma do campo "Pessoa associada"), com motivo "vinculação automática – <critério>" no histórico de cada vínculo. Reversível pelo backup.
4. Conferência final: contagem aplicada por critério, zero conflitos, e lista dos que ficaram de fora.

## Garantias
- Não concede acesso, não reativa contas, não muda cargos ou permissões.
- Não substitui vínculo existente.

## Detalhes técnicos
- Etapa 3 em uma transação, chamando a função de vínculo de 0516 por par (respeita guards e eventos imutáveis); backup em tabela privada do lote.
- Sem migration de esquema; nenhuma alteração em `src/`.
