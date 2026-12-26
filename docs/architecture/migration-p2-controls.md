# Migração P2 — controles temporários (privados, desligados por padrão)

Migrações: `drizzle/migrations/0576_migration_p2_private_controls.sql`,
`drizzle/migrations/0577_migration_p2_upload_terminal_proofs.sql` (comprovantes terminais) e
`drizzle/migrations/0578_migration_p2_server_routed_uploads.sql` (envio pelo servidor).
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
| Declarar fim dos links do emissor   | `SELECT migration_private.barrier_mark_covered('<escritor>');` |
| Admissões abertas por tipo          | `SELECT migration_private.barrier_open_admissions();`          |
| Anular admissão (exige comprovante) | `SELECT migration_private.barrier_void('<admissão>');`         |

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
| Envios de Mídia, Reuniões, Pessoas, Propostas e SDR         | registro (envio pelo servidor: admissão + comprovante; ver 0578)       |
| Tarefas agendadas (`runCronWithLogging`)                    | registro (`cron_run_logs`)                                             |
| Envio direto pelo navegador                                 | só bloqueio (política restritiva em `storage.objects`)                 |
| Recebimento do WhatsApp                                     | só bloqueio do processamento; a entrada continua gravada e deduplicada |
| Envios privilegiados do servidor                            | **sem cobertura**                                                      |
| Auth (serviço e chamadas administrativas)                   | **sem cobertura**                                                      |
| Demais recebimentos externos                                | **sem cobertura**                                                      |
| Gravações comuns em tabelas pela API de dados               | **sem cobertura**                                                      |

Enquanto existir linha diferente de "registro", `barrier_seal()` recusa. Isso é intencional.

### Comprovantes terminais (0577)

Uma admissão de envio só sai de `admitted` com um comprovante em
`migration_private.upload_terminal_proofs`: um por admissão, vinculado ao pedido
(`request_id`), à admissão, à versão da barreira, ao bucket, ao SHA-256 do caminho e à
operação; o resumo do comprovante é calculado no banco e é único. `migration_p2_complete`,
`barrier_void`, `barrier_reconcile` e `barrier_seal` exigem `upload_proven`. Presença ou
ausência do objeto, expiração do link, tempo esgotado, informação do navegador e
inventário nunca valem como prova. `barrier_seal()` reconfere tudo a cada chamada; um selo
que deixou de valer volta para `draining`.

Entrada dos comprovantes: `public.migration_p2_upload_proof(...)`, só `service_role`,
repetição idêntica é aceita sem duplicar, comprovante diferente para a mesma admissão é
recusado. O único comprovante que a plataforma oferece hoje é a resposta do próprio serviço
de armazenamento ao pedido autenticado do servidor; por isso a função aceita apenas
`failed` (recusa explícita HTTP 4xx, exceto 408, ao emitir o link: não existe link, logo
nada pode ser enviado nem reutilizado).

A tabela de caminhos vigente está na seção da 0578. Reversão da 0577 que preserva as
evidências: `docs/architecture/migration-p2-0577-rollback.sql`.

### Envio pelo servidor (0578)

Os cinco fluxos (Mídia, Reuniões, Pessoas, Propostas, SDR) não emitem mais link de envio.
O navegador manda o arquivo para a função de servidor do próprio fluxo (as mesmas
permissões de antes), com um identificador único do envio e o SHA-256 do conteúdo
(`src/lib/upload-form.ts`). O servidor (`provenStorageUpload`):

1. confere tipo, tamanho medido e integridade;
2. grava a admissão no banco (`migration_p2_admit_server`, mesma trava do fechamento da
   barreira; um identificador admite no máximo uma gravação, para sempre);
3. envia o arquivo ao armazenamento com o cliente do servidor (`upsert: false`);
4. grava o comprovante com a resposta definitiva do armazenamento e encerra a admissão.

| Resposta do armazenamento ao pedido do servidor    | Desfecho                                                          |
| -------------------------------------------------- | ----------------------------------------------------------------- |
| Aceite com identificador do objeto e mesmo caminho | `completed` com comprovante                                       |
| Recusa explícita (HTTP 4xx, exceto 408)            | `failed` com comprovante                                          |
| Exclusão confirmada / nada excluído                | `deleted` / `failed` com comprovante                              |
| Rede, tempo esgotado, 5xx, resposta incompleta     | **nenhum**: admissão aberta, o selo recusa (inclusive após reinício) |
| Comprovante não gravado depois do aceite           | arquivo fica, admissão aberta, o selo recusa                      |

- `completed`, `replaced` e `deleted` só valem para admissão com `transport = 'server'`,
  operação correspondente e o mesmo `request_id`. Admissão de link (`signed_url`) continua
  só com `failed`: link antigo nunca é presumido concluído.
- Nenhuma admissão marca mais `covered_since` sozinha. O fim da emissão de links de cada
  emissor é declarado pelo operador com `barrier_mark_covered('<escritor>')` **depois da
  publicação**, e o selo ainda espera 2 h (validade dos links antigos) a partir daí.
- Sem caminho de retorno: barreira ativa ou admissão não confirmada interrompem o envio; não
  existe emissão de link como alternativa.
- As exclusões de arquivo desses fluxos (mídia, gravação de reunião, material do SDR) usam o
  mesmo registro (`provenStorageRemove`).

Limites reais do servidor: o arquivo passa inteiro pela memória do servidor (128 MB por
instância, compartilhada entre pedidos; pedido de até 100 MB). Por isso o teto é
`SERVER_UPLOAD_MAX_BYTES` = 20 MB por arquivo (Propostas 5 MB, SDR 16 MB). Gravações de
reunião acima de 20 MB não cabem neste caminho.

Reversão que preserva as evidências: `docs/architecture/migration-p2-0578-rollback.sql`
(banco) e reversão do commit de código. Reverter só o banco deixa os envios fechados
(falha fechada), nunca reabre links.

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

## Cerca de gravações em tabelas (0580) — instalada desligada

`drizzle/migrations/0580_migration_p2_table_write_fence.sql` cobre o caminho
`data_api_table_writes` nas 619 tabelas próprias de `public` e `techerp_api`:

- `migration_private.p2_fence`: linha única com `barrier_version` e `until_at`. Instalada
  com ambos nulos (desligada). O prazo exige versão e fica limitado a 5 minutos pelo
  relógio do banco.
- `migration_private.p2_guard()`: gatilho por comando `p2_final_guard` (INSERT, UPDATE,
  DELETE e TRUNCATE) em cada tabela; recusa com `55000` só enquanto `until_at` estiver no
  futuro. Sem acesso para `anon`, `authenticated` e `service_role`.
- Não há rota, função de servidor, tela nem função de ativação: ligar a cerca é ato
  privado do dono do banco e depende de revisão própria. Não usa a trava consultiva da
  barreira (`7202612240576`).
- Limites: toda gravação trava a mesma linha da cerca (custo não medido sob carga); a
  ativação espera as transações de gravação abertas e enfileira as novas; tabelas criadas
  depois e os demais esquemas privados ficam fora; a instalação só repete em banco com o
  mesmo inventário.
- Reversão (não executada): `docs/architecture/migration-p2-0580-rollback.sql`.
- Contrato: `p2-table-write-fence-0580`; evidência focal em
  `src/lib/migration/fence0580.test.ts`.
