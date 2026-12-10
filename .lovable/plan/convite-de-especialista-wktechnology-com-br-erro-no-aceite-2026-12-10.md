# Convite de especialista@wktechnology.com.br — erro "{}" no aceite

Porte P, estimativa 45–75 min. Sem publicar.

## O que já foi conferido
- Convite pendente no WK, criado hoje às 10:09, válido até 24/12, papel Membro, um Cargo escolhido, conjunto de permissões definido, identidade "externa" com justificativa.
- Nenhuma conta foi criada para esse e-mail: o erro acontece antes da criação da conta, então nada ficou pela metade.
- Os registros do servidor da última hora não mostram o erro, e a tela de aceite transforma qualquer falha não reconhecida em texto genérico — por isso apareceu "{}". A causa exata ainda não está confirmada.

## Passos
1. Reproduzir o aceite com um convite descartável igual (mesmo cargo, conjunto e identidade externa) e capturar a resposta real do servidor.
2. Corrigir a causa encontrada. Suspeitas, em ordem: verificação de identidade do convite (cargo novo + identidade externa), validação do telefone, ou falha devolvida pelo banco sem texto.
3. Fazer a tela de aceite e o servidor sempre mostrarem uma mensagem em português legível, nunca "{}", e registrar a falha no servidor sem dados sensíveis.
4. Teste automático para o caso reproduzido.
5. Validar no navegador o aceite completo do convite descartável, limpar os dados temporários e pedir que o especialista tente de novo (o convite atual continua válido; reenviar só se a correção exigir).

## Detalhes técnicos
- Fluxo: `consumeInvite` em `src/lib/workspace-invites.functions.ts` → `workspace_invite_identity_preflight` → criação da conta → `workspace_invite_identity_complete` → gatilho `workspace_invite_apply_job_roles` (0544/0545).
- Tela: `src/routes/accept-invite.$token.tsx` (toast usa `err.message`).
- Normalizar erros com `cleanDbError` e mensagem de fallback; não alterar permissões nem cargos.
