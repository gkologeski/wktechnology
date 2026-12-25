# Preparação para retenção independente

Branch de revisão. Não ativar a manutenção ao instalar o código.

## Antes de integrar

- Exigir no servidor o binding privado RESTRICTED_RESERVATIONS da mesma instalação e do mesmo emissor de sessão. Métodos issue, recover, read e putOnce. Validar RPCs de reserva, leitura e confirmação no banco correspondente. Nunca usar uma identidade do destino na origem. Sem o binding, os dois novos envios falham antes da reserva. Não integrar em um runtime sem esse suporte.
- O arquivo receiver-contract.sql documenta a função do destino independente. Não aplicar na origem. Verificar as políticas RLS e o vínculo com expiração do principal sem BYPASSRLS. A resposta 204 assinada só pode sair após commit durável.
- Manter P2_CAPTURE_ONLY ausente até validar o receptor. Configurar P2_HOLD_CONFIG como segredo exclusivo do servidor com endpoint HTTPS /private/hold8/v1 e routes. Cada entrada contém provider, resource, workspace e channel UUIDs para estes dois últimos, encryption e authentication (chaves distintas de 32 bytes em hex minúsculo por escopo). Preservar as chaves de leitura dos pacotes durante toda a retenção.
- resource em forsign é o UUID do workspace. Em payments é JSON.stringify([env,quoteId]) para cada cotação paga reconhecida. Em unipile é o ID de conta. Em whatsapp P2_WHATSAPP_RESOURCE pressupõe um único canal por segredo. Recusar a ativação para múltiplos canais sem associação verificada. Eventos sem mapeamento recebem 503. Para ForSign e Unipile a identidade é o hash do corpo, sem garantia de deduplicação entre serializações distintas.
- Validar cobertura de todos os recursos, limites de tamanho e retentativas de cada provedor antes de habilitar P2_CAPTURE_ONLY=1. O receptor deve negar colisões. Não suspender o processo que recebe os webhooks. Sem ingresso independente do processo não há garantia durante indisponibilidade total.
- Reversão com origem ainda como autoridade única, sem entregas em trânsito e com reconciliação da fila por ID. Desativar captura e voltar à revisão anterior coordenadamente. Preservar a fila cifrada e não executar replay automático. Bloquear o corte enquanto houver recibos faltantes ou escritores sem drenagem comprovada.
