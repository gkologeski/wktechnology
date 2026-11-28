-- CELULAR-PILOTO: aggregate hard stop, shared across actors, sessions and retries.
-- Leave 0489, its historical ledger rows and its original ACLs intact.
alter table public.apollo_mobile_5000_attempts
  add constraint apollo_mobile_5000_pilot_slot_cap check (slot <= 10);
--> statement-breakpoint
create or replace function public.reserve_apollo_mobile_5000(w uuid, c uuid, u uuid, identity text)
returns integer
language plpgsql security invoker set search_path = pg_catalog as $$
declare next_slot integer;
begin
  perform pg_advisory_xact_lock(hashtextextended('techerp:apollo-mobile-5000', 0));
  select coalesce(max(slot), 0) + 1 into next_slot from public.apollo_mobile_5000_attempts;
  if next_slot > 10 then return null; end if;
  insert into public.apollo_mobile_5000_attempts(slot, workspace_id, contact_id, actor_id, identity_hash)
  values (next_slot, w, c, u, identity)
  on conflict do nothing
  returning slot into next_slot;
  return next_slot;
end;
$$;
