create function migration_private.hold_effects96() returns bigint language plpgsql security invoker set search_path=pg_catalog set lock_timeout='1s' as $fn$ 
declare b migration_private.write_barrier; result jsonb;
begin
perform pg_advisory_xact_lock(7202612240576);
select * into strict b from migration_private.write_barrier for update;
if b.state is distinct from 'open' then raise exception 'busy'; end if;
perform 1 from migration_private.p2_fence where singleton and until_at is null and barrier_version is null for update;
if not found then raise exception 'occupied'; end if;
result:=migration_private.barrier_activate(1);
if result->>'ok' is distinct from 'true' then raise exception 'refused'; end if;
update migration_private.p2_fence set until_at=(result->>'expires_at')::timestamptz,barrier_version=(result->>'version')::bigint where singleton;
if not found then raise exception 'missing'; end if;
return (result->>'version')::bigint; end; $fn$;
revoke all on function migration_private.hold_effects96() from public, anon, authenticated, service_role;
create function migration_private.release_effects96(expected bigint) returns void language plpgsql security invoker set search_path=pg_catalog set lock_timeout='1s' as $fn$ 
declare b migration_private.write_barrier;
begin
perform pg_advisory_xact_lock(7202612240576);
select * into strict b from migration_private.write_barrier for update;
if b.state is distinct from 'draining' or b.version is distinct from expected then raise exception 'drift'; end if;
update migration_private.p2_fence set until_at=null,barrier_version=null where singleton and until_at=b.expires_at and barrier_version=b.version;
if not found then raise exception 'drift'; end if;
perform migration_private.barrier_deactivate();
if not exists(select from migration_private.write_barrier where state='open') then raise exception 'release failed'; end if;
end; $fn$;
revoke all on function migration_private.release_effects96(bigint) from public, anon, authenticated, service_role;