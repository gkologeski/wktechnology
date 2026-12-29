#!/bin/bash
set -eu
dir=$(mktemp -d /tmp/wk-hybrid.XXXXXX)
initdb --auth-local=trust --auth-host=reject --no-locale -E UTF8 -D "$dir/data" >/dev/null
pg_ctl -D "$dir/data" -o "-k $dir -h ''" -l "$dir/out" -w start
trap 'pg_ctl -D "$dir/data" -m fast stop' EXIT
sed -n '42,52p' drizzle/migrations/0334_contract_accepted_proposal.sql > "$dir/source.sql"
sed -n '31,66p' drizzle/migrations/0461_purchase_contracts_from_sale_proposal.sql > "$dir/guard.sql"
psql -v source="$dir/source.sql" -v guard="$dir/guard.sql" -X -h "$dir" -d postgres -v ON_ERROR_STOP=1 <<'SQL'
create role anon;
create role authenticated;
create schema extensions;
create extension pgcrypto schema extensions;
create type proposal_status as enum ('sent','accepted','rejected','draft');
create table proposals(id uuid,workspace_id int,version int,locked boolean,status proposal_status,variables jsonb,public_token text,sent_at timestamptz,expires_at timestamptz,decided_at timestamptz);
create table quotes(id int);
create table proposal_document_versions(proposal_id uuid,workspace_id int,version int,document jsonb);
\i drizzle/migrations/0587_hybrid_proposals.sql
insert into proposals values('00000000-0000-0000-0000-000000000001',1,7,false,'draft','{"technical_files":[{"name":"escopo.pdf","base64":"JVBERi0xLjUKJSVFT0Y="}]}','test-proposal-12345');
update proposals set status='sent',locked=true,sent_at=now();
insert into proposal_document_versions values('00000000-0000-0000-0000-000000000001',1,7,'{"proposal":{"version":7}}');
create table contracts(proposal_id uuid,workspace_id int,role text,metadata jsonb,deal_id uuid,quote_id uuid,counterparty_company_id uuid);
\i :source
\i :guard
create trigger accepted_guard before insert on contracts for each row execute function contract_accepted_proposal_guard();
do $$
begin
 begin
 update proposals set variables='{}';
 raise exception 'changed' using errcode='XX000';
 exception when raise_exception then null;
 end;
 begin
 perform sales_public_decision('proposals','test-proposal-12345','accept','technical-v6');
 raise exception 'accepted old version' using errcode='XX000';
 exception when raise_exception then null;
 end;
 perform sales_public_decision('proposals','test-proposal-12345','accept','technical-v7');
 assert (select status='accepted' from proposals);
 assert (select document#>>'{proposal,technical_manifest,0,name}'='escopo.pdf' from proposal_document_versions);
insert into contracts(proposal_id,workspace_id,role) select id,workspace_id,'provider' from proposals;
assert (select metadata#>>'{accepted_proposal,proposal,technical_manifest,0,name}'='escopo.pdf' from contracts);
assert (select metadata#>>'{accepted_proposal,proposal,version}'='7' from contracts);
end $$;
SQL
