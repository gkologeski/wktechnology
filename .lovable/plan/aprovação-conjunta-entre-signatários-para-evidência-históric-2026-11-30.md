# Aprovação conjunta entre signatários para evidência histórica

Porte M · estimativa 45–60 min · não publica.

## Objetivo
Permitir validar a evidência ForSign 803 do aditivo C-202611-5749 (NEXID) quando todos os gestores disponíveis são signatários, sem eliminar a auditoria.

## Regra nova
- Atestação por revisor independente continua valendo e é preferida (1 pessoa basta).
- Quando o revisor é signatário, a atestação passa a exigir **dois signatários diferentes**:
  1. o primeiro registra a conferência (checklist + justificativa) → status "aguardando 2ª aprovação";
  2. um segundo signatário, outra pessoa, confere e confirma com justificativa própria → "atestada".
- Ambos precisam da permissão `techcontracts.signature_evidence.attest.workspace`, membership ativo e workspace correto; deny prevalece.
- Ninguém aprova duas vezes; a mesma pessoa não pode ser a 1ª e a 2ª.
- Divergência registrada por qualquer um encerra o pedido como "divergente".
- Se o contrato mudar entre as aprovações, o pedido é invalidado (regra existente).
- A tela mostra um aviso claro de que é aprovação entre signatários (segregação reduzida) e isso fica gravado na trilha.

## O que não muda
Hashes, assinatura, TechHire, faturamento e tarefa financeira de Aline Wolf (encerramento manual) permanecem como estão. Nenhuma atestação real é feita por mim.

## Etapas
1. Migração: colunas de 2ª aprovação na tabela de atestações (aprovador, justificativa, data, modo "conjunta"), status pendente; RPCs ajustadas no servidor.
2. Diálogo no painel de assinaturas: fluxo 1ª/2ª aprovação, aviso de segregação reduzida, estados de carregamento/erro.
3. Ajuda (artigo + bump de versão) e contrato de permissões atualizados.
4. Testes: permitido, sem chave, deny, outro workspace, inativo, mesma pessoa duas vezes, divergência, invalidação por edição; `permissions:check`, lint, build; Playwright somente leitura.

## Detalhes técnicos
- Migração aditiva (nova numeração após 0511), sem alterar a 0511.
- RPC `attest` verifica: se ator ∉ signatários → atesta direto; se ∈ signatários → cria/completa pendência; segundo ator ≠ primeiro e também ∈ signatários ou independente.
- Fingerprint recalculado no servidor nas duas etapas e precisa coincidir.

## Depois da publicação (por vocês)
Conceder a permissão a dois signatários (ex.: Guilherme e Sabrina) em Configurações › Permissões e executar as duas aprovações após comparar o PDF assinado com o conteúdo atual.
