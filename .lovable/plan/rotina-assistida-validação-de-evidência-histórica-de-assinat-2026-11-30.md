# Rotina assistida: validação de evidência histórica de assinatura

Porte: M · Estimativa: 60–90 min (preparar + testar), sem publicação.

## Objetivo
Permitir que uma pessoa autorizada (Financeiro/Jurídico) confira um PDF já assinado (ex.: ForSign 803 da NEXID) contra a versão atual do contrato e, somente após confirmação humana explícita, registre uma atestação auditável. O sistema nunca marca nada como assinado sozinho e nunca reescreve hashes.

## Fluxo para o usuário
```text
Conferir aprovações e assinaturas
  └─ "Validar evidência histórica" (só aparece se houver evidência externa não revogada que não confere com a versão atual)
       1. Diagnóstico: data da assinatura, signatários, hash assinado x hash atual,
          eventos posteriores (ativação de serviço, aceite de minuta) e causa provável
       2. Conferência lado a lado: PDF assinado (link privado temporário) x resumo atual
          (horas, valor, condições de pagamento, vigência, partes)
       3. Checklist obrigatório + justificativa escrita
       4. Decisão:
          - "Conteúdo idêntico — atestar"  → registra atestação e a jornada reavalia
          - "Conteúdo divergente"          → registra recusa; orienta nova assinatura da versão atual
```

## Regras
- Primeiro passo da execução: reconfirmar no banco a evidência, os hashes e a ausência de âncora de serviço da NEXID antes de construir.
- Atestação vale apenas para a combinação evidência + hash atual do momento; qualquer alteração posterior no contrato a invalida.
- Quem atesta não pode ser signatário do próprio documento; exige justificativa mínima e confirmação dupla.
- Evidência original, hashes e tarefa do Financeiro ficam intactos; a tarefa continua sendo encerrada manualmente.
- Não libera TechHire nem registra pagamento/execução.

## Detalhes técnicos
- Migration nova: tabela `contract_signature_attestations` (workspace_id, contract_id, evidence_id, signed_fingerprint, current_fingerprint, decision, checklist jsonb, justification, attested_by, attested_at, revoked_at), com GRANT → RLS → policies; inserção só via RPC `SECURITY DEFINER` `contract_attest_historical_evidence` que valida membership ativo, workspace, permissão, deny, não-signatário e recalcula o fingerprint no servidor; evento em `hiring_signature_events` (`external_attested`).
- Validador da jornada (`journey-signature.ts` / função SQL) passa a aceitar evidência externa quando existir atestação válida para o fingerprint atual.
- Nova permissão `techcontracts.signature_evidence.attest` no catálogo e em `/settings/permissions`, sem concessão automática a cargos.
- Server functions finas em `src/lib/contracts/signature-attestation.functions.ts`; lógica em `.server.ts`; PDF via URL assinada curta do bucket privado.
- UI no diálogo existente de assinaturas, com estados de carregamento, vazio, erro e desabilitado.
- Testes: regra de fingerprint/expiração, cinco cenários de permissão (permitido, sem chave, deny, outro workspace, inativo), signatário bloqueado; contrato de permissão; artigo de Ajuda e `help:coverage`.

## Fora do escopo
Executar a atestação da NEXID (fica para a pessoa autorizada), publicar, encerrar tarefas.
