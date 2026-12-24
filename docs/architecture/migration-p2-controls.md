# Migração P2 — controles temporários (privados, desligados por padrão)

Migração: `drizzle/migrations/0576_migration_p2_private_controls.sql`.
Código: `src/lib/migration/write-barrier.server.ts`, `src/lib/migration/selective-transport.server.ts`.

Nenhum controle tem rota, server function ou tela. Toda operação administrativa é uma
função do schema não exposto `migration_private`, sem permissão para `anon`,
`authenticated` ou `service_role`; só a administração direta do banco executa.

## 1. Barreira de escrita

Estados: `open` (padrão) → `draining` (admissão negada) → `sealed` (drenagem provada) → `open`.

| Operação                            | Função                                                         |
| ----------------------------------- | -------------------------------------------------------------- |
| Consultar                           | `SELECT migration_private.barrier_state();`                    |
| Ligar (1–60 min, sem prorrogação)   | `SELECT migration_private.barrier_activate(<minutos>);`        |
| Selar (prova de drenagem)           | `SELECT migration_private.barrier_seal();`                     |
| Desligar (rollback)                 | `SELECT migration_private.barrier_deactivate();`               |
| Marcar emissor publicado            | `SELECT migration_private.barrier_mark_covered('<escritor>');` |
| Anular link não usado e já inválido | `SELECT migration_private.barrier_void('<admissão>');`         |

- Expiração pelo relógio do banco; ao expirar tudo volta a funcionar sozinho. Ligar de novo
  é sempre um ato manual e gera nova versão.
- Admissão e fechamento usam a mesma trava: uma admissão ou é gravada antes do fechamento
  ou já o encontra fechado.
- O registro guarda apenas escritor, operação, bucket, SHA-256 do caminho, versão, estado e
  horários. Sem caminho, nome de arquivo ou conteúdo.
- Expiração, tempo limite ou fila vazia nunca contam como drenagem. O selo é recusado
  enquanto houver: escritor sem cobertura de registro, emissor cujo registro é mais novo
  que a validade dos links (2 h), admissão sem desfecho, ou tarefa agendada sem término.

### Cobertura (`migration_private.writers`)

| Escritor                                                    | Cobertura                                                              |
| ----------------------------------------------------------- | ---------------------------------------------------------------------- |
| Links de envio de Mídia, Reuniões, Pessoas, Propostas e SDR | registro (admissão + prova pelo objeto gravado)                        |
| Tarefas agendadas (`runCronWithLogging`)                    | registro (`cron_run_logs`)                                             |
| Envio direto pelo navegador                                 | só bloqueio (política restritiva em `storage.objects`)                 |
| Recebimento do WhatsApp                                     | só bloqueio do processamento; a entrada continua gravada e deduplicada |
| Envios privilegiados do servidor                            | **sem cobertura**                                                      |
| Auth (serviço e chamadas administrativas)                   | **sem cobertura**                                                      |
| Demais recebimentos externos                                | **sem cobertura**                                                      |
| Gravações comuns em tabelas pela API de dados               | **sem cobertura**                                                      |

Enquanto existir linha diferente de "registro", `barrier_seal()` recusa. Isso é intencional.

## 2. Transporte seletivo

Conjunto fixo, derivado por perfil e nunca por parâmetro: 1 conversa, 14 mensagens,
1 inscrição pausada, 9 turnos finalizados, 6 ações e 1 workspace (32 linhas). Se o perfil
não corresponder a exatamente uma conversa, nada é selado.

| Operação                          | Função                                                                               |
| --------------------------------- | ------------------------------------------------------------------------------------ |
| Consultar (sem dados)             | `SELECT migration_private.transfer_state();`                                         |
| Selar o manifesto (IDs + SHA-256) | `SELECT migration_private.transfer_manifest_seal();`                                 |
| Armar uma tentativa (1–15 min)    | `SELECT migration_private.transfer_arm(<minutos>);`                                  |
| Desarmar                          | `SELECT migration_private.transfer_disarm();`                                        |
| Desfazer a preparação             | `SELECT migration_private.transfer_reset();`                                         |
| Resolver tentativa sem desfecho   | `SELECT migration_private.transfer_resolve_uncertain('<id>', 'accepted'\|'failed');` |

Pré-requisitos para qualquer envio (todos obrigatórios):

1. Segredos do servidor `TECHERP_PROD_TRANSFER_URL` (https, destino fixo aprovado) e
   `TECHERP_PROD_TRANSFER_SIGNING_KEY` (chave exclusiva deste transporte, 32+ caracteres),
   cadastrados em Configurações do projeto → Segredos. Sem eles o adaptador não consulta o banco.
2. Destino implementando o contrato descrito no cabeçalho de `selective-transport.server.ts`.
3. Código publicado.
4. Manifesto selado e controle armado no banco.

Cada janela armada permite uma tentativa, feita pelo ciclo agendado existente (até ~2 min).
O pacote só sai se todas as linhas ainda conferem com o manifesto no mesmo instantâneo.
Redirecionamento é recusado; falha de rede ou recibo inválido fica como "incerto" e bloqueia
novas tentativas até resolução manual. O recibo guarda só identificador, estado, horário,
código HTTP e resumo — nunca dados.

## Remoção

Depois da migração: remover as chamadas em `src/lib/migration/`, as três políticas
`migration_p2_gate_*` e o schema `migration_private` em uma migração própria.
