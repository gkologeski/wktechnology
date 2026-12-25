-- Reference only for the independent destination. Not an application migration. Requires existing queue, scoped policies and restricted principal.
alter table hold8.queue force row level security;
create table hold8.binding(workspace uuid not null,provider text not null check(provider in ('payments','forsign','unipile','whatsapp')),channel uuid not null, principal name not null,valid_until timestamptz not null,primary key(workspace,provider,channel));
alter table hold8.binding enable row level security;
alter table hold8.binding force row level security;
revoke all on hold8.binding from public;
create function hold8.retain(w uuid,p text,c uuid,d bytea,h bytea,b bytea)
returns text language plpgsql security invoker set search_path='' as $$
declare same boolean;
begin
 if d is null or h is null or b is null or octet_length(d)<>32 or octet_length(h)<>32 or octet_length(b) not between 29 and 4000028 then raise exception 'invalid'; end if;
 perform 1 from hold8.binding where (workspace,provider,channel)=(w,p,c) and principal=session_user and valid_until>clock_timestamp() for share;
 if not found then raise exception 'closed'; end if;
 insert into hold8.queue(workspace,provider,channel,event,digest,packet) values(w,p,c,d,h,b) on conflict do nothing;
 select digest=h into same from hold8.queue where (workspace,provider,channel,event)=(w,p,c,d);
 if same is distinct from true then raise exception 'conflict';end if;
 return 'held';
end$$;
revoke all on function hold8.retain(uuid,text,uuid,bytea,bytea,bytea) from public;
