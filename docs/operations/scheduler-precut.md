# Recuperação das agendas antes da troca de ambiente

Este documento descreve uma manutenção das 36 agendas de negócio na origem. Sua publicação não cria, altera ou ativa tarefas. O modelo não tem janela, identificadores do ambiente nem mecanismo de execução. A instalação exige uma decisão operacional separada. Não o use para realizar uma transferência de autoridade.

## O que conferir

1. Confirmar em leitura que só a origem admite escrita comercial. Manter o destino isolado por controle independente. A fase de preparação do destino, por si, ainda permite gravações.
2. Manter o banco e o agendador disponíveis. A recuperação depende dos dois. Reservar a manutenção contra alterações administrativas concorrentes durante todo o intervalo. A trava da transação dura apenas até a sua conclusão.
3. Confirmar em um manifesto privado o par de ambientes, o dono e a versão de cada uma das 36 agendas, a definição do observador independente e a ausência de outro controlador. Recusar divergência, histórico incompleto, execução desconhecida, fila ou transferência pendente e falha na coleta. Preservar as posições históricas sob revisão individual e sem reprocessamento.
4. Conferir a retenção dos eventos e o impedimento de envios. Uma tarefa sem comprovante terminal continua inconclusiva. Suspender as agendas não comprova a conclusão dos uploads ou das operações de autenticação.

## Veto em duas etapas

Executar o mesmo veto antes de programar a recuperação e antes de reativar qualquer tarefa. A consulta de estado e as alterações devem pertencer à mesma transação serializável. O operador já precisa ter os direitos necessários. A primeira trava é compartilhada com o mecanismo da barreira. A trava de leitura da linha de autoridade impede uma transição concorrente que exija trava exclusiva.

Modelo incompleto para revisão, sem parâmetros reais. Os nomes entre chaves dependem do manifesto conferido pelo operador.

```text
IF NOT pg_catalog.pg_try_advisory_xact_lock_shared({{barrier_lock}}) THEN
     RAISE EXCEPTION 'maintenance transition in progress';
   END IF;
   PERFORM 1 FROM techerp_handoff26.state a
    WHERE a.singleton AND a.site='source' AND a.phase='primary' AND a.seq=0 AND a.turn=0
      AND a.pair='{{source_pair}}' AND a.peer_stamp IS NULL
      AND EXISTS (SELECT FROM techerp_handoff26.log b WHERE b.seq=0 AND b.turn=a.turn
        AND b.phase=a.phase AND b.xid=a.xid AND b.stamp=a.stamp AND b.peer_stamp IS NULL)
      AND NOT EXISTS (SELECT FROM techerp_handoff26.log b WHERE b.seq<>0)
    FOR SHARE OF a NOWAIT;
   IF NOT FOUND THEN RAISE EXCEPTION 'source authority unconfirmed'; END IF;
   PERFORM 1 FROM migration_private.write_barrier WHERE singleton AND state='open' AND version=0 FOR SHARE NOWAIT;
   IF NOT FOUND THEN RAISE EXCEPTION 'barrier changed'; END IF;
   PERFORM 1 FROM migration_private.p2_fence WHERE singleton AND until_at IS NULL AND barrier_version IS NULL FOR SHARE NOWAIT;
   IF NOT FOUND THEN RAISE EXCEPTION 'fence changed'; END IF;
   PERFORM 1 FROM migration_private.transfer_control WHERE singleton AND enabled IS FALSE AND armed_until IS NULL FOR SHARE NOWAIT;
   IF NOT FOUND THEN RAISE EXCEPTION 'transfer not confirmed idle'; END IF;
```

## Recuperação

No procedimento privado, o registro do controlador de recuperação e a suspensão das 36 agendas precisam ser atômicos. Preservar o observador. A programação prevista verifica o vencimento a cada cinco segundos. A tentativa de retorno começa a partir de quatro minutos e 34 segundos contados do minuto de referência. Uma falha ou divergência pode prolongar a pausa.

Abaixo está o modelo do corpo interno de recuperação, com os marcadores do formatador PostgreSQL preservados. Os quatro parâmetros posicionais são o conjunto fechado de assinaturas, a versão suspensa, o nome exclusivo do controlador e o vencimento absoluto. Nenhum deles acompanha o documento.

```text
$body$
 BEGIN ISOLATION LEVEL SERIALIZABLE;
 DO $resume$
 DECLARE j bigint; e jsonb:=%L; ownver text:=%L; selfname text:=%L; cid bigint;
 BEGIN
   PERFORM set_config('lock_timeout','500ms',true);
   IF clock_timestamp()<%L::timestamptz THEN RETURN; END IF;
   IF current_setting('transaction_isolation') <> 'serializable' OR NOT pg_try_advisory_xact_lock({{scheduler_lock}}) THEN RETURN; END IF;
   IF NOT pg_catalog.pg_try_advisory_xact_lock_shared({{barrier_lock}}) THEN
     RAISE EXCEPTION 'maintenance transition in progress';
   END IF;
   PERFORM 1 FROM techerp_handoff26.state a
    WHERE a.singleton AND a.site='source' AND a.phase='primary' AND a.seq=0 AND a.turn=0
      AND a.pair='{{source_pair}}' AND a.peer_stamp IS NULL
      AND EXISTS (SELECT FROM techerp_handoff26.log b WHERE b.seq=0 AND b.turn=a.turn
        AND b.phase=a.phase AND b.xid=a.xid AND b.stamp=a.stamp AND b.peer_stamp IS NULL)
      AND NOT EXISTS (SELECT FROM techerp_handoff26.log b WHERE b.seq<>0)
    FOR SHARE OF a NOWAIT;
   IF NOT FOUND THEN RAISE EXCEPTION 'source authority unconfirmed'; END IF;
   PERFORM 1 FROM migration_private.write_barrier WHERE singleton AND state='open' AND version=0 FOR SHARE NOWAIT;
   IF NOT FOUND THEN RAISE EXCEPTION 'barrier changed'; END IF;
   PERFORM 1 FROM migration_private.p2_fence WHERE singleton AND until_at IS NULL AND barrier_version IS NULL FOR SHARE NOWAIT;
   IF NOT FOUND THEN RAISE EXCEPTION 'fence changed'; END IF;
   PERFORM 1 FROM migration_private.transfer_control WHERE singleton AND enabled IS FALSE AND armed_until IS NULL FOR SHARE NOWAIT;
   IF NOT FOUND THEN RAISE EXCEPTION 'transfer not confirmed idle'; END IF;
   SELECT jobid INTO STRICT cid FROM cron.job WHERE username=current_user AND database=current_database()
      AND active AND schedule='5 seconds' AND jobname=selfname AND xmin::text=ownver;
   IF (SELECT count(*) FROM cron.job)<>38
       OR NOT EXISTS (SELECT FROM cron.job WHERE jobid={{observer_id}} AND username=current_user
          AND database=current_database() AND active AND xmin::text='{{observer_version}}')
     THEN RAISE EXCEPTION 'recovery inventory drift'; END IF;
   FOR j IN SELECT jobid FROM cron.job WHERE username=current_user AND database=current_database() AND NOT active
       AND jobid<>{{observer_id}} AND xmin::text=ownver AND e->>jobid::text=encode(sha256(convert_to(jsonb_build_array(jobid,jobname,schedule,command,database,username,nodename,nodeport)::text,'UTF8')),'hex') ORDER BY jobid LOOP
     PERFORM cron.alter_job(j,active=>true);
     IF NOT EXISTS(SELECT 1 FROM cron.job WHERE jobid=j AND username=current_user AND active AND e->>jobid::text=encode(sha256(convert_to(jsonb_build_array(jobid,jobname,schedule,command,database,username,nodename,nodeport)::text,'UTF8')),'hex'))
       THEN RAISE EXCEPTION 'concurrent edit'; END IF;
   END LOOP;
   IF (SELECT count(*) FROM cron.job WHERE username=current_user AND database=current_database() AND active AND xmin::text=(pg_current_xact_id()::text::bigint %% 4294967296)::text AND e->>jobid::text=encode(sha256(convert_to(jsonb_build_array(jobid,jobname,schedule,command,database,username,nodename,nodeport)::text,'UTF8')),'hex'))=36 THEN
     IF cron.unschedule(cid) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'controller retirement failed'; END IF;
     IF EXISTS(SELECT FROM cron.job WHERE jobid=cid OR jobname=selfname) THEN RAISE EXCEPTION 'controller still present'; END IF;
   ELSE
     RAISE EXCEPTION 'return incomplete, retain controller';
   END IF;
 END $resume$;
 COMMIT;
 $body$
```

## Evidências e reversão

- Exigir uma leitura separada que identifique o controlador, o corpo integral, a geração e um disparo anterior ao vencimento com as 36 agendas inativas. Depois, exigir confirmação de 36 agendas ativas, definições preservadas, uma versão nova comum, observador intacto e retirada do controlador exato.
- Se a autoridade mudou, mesmo que tenha depois voltado à origem, invalidar a geração de recuperação. Se uma trava falhar ou a transferência estiver armada, não reabrir as agendas. Manter a contenção e verificar o diário dos dois ambientes.
- Erro ao reativar qualquer agenda ou remover o controlador deve reverter a tentativa inteira. Não reativar parcialmente. Uma recuperação inconclusiva exige leitura independente e intervenção se a causa persistir. Não repetir a transação inicial após perda de resposta.
- Guardar os comprovantes operacionais fora do repositório. Remover este documento reverte apenas a documentação. Não remove um controlador já instalado no banco. Manter fechados os consumidores do ambiente inativo até a reconciliação e a transferência comprovadas.
