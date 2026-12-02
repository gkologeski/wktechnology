-- The quote wizard can select an issuing legal entity, but the column-level
-- write allowlist from 0223 predates that field. 0331 enabled its SELECT only
-- on quotes, while granting proposal writes. Restore precisely this missing
-- quote column permission; never grant whole-table access or public_token.
-- Existing quote RLS, active membership/deny checks, legal entity tenant and
-- active-state validation, and the accepted-quote guard remain unchanged.
GRANT INSERT (legal_entity_id), UPDATE (legal_entity_id)
  ON TABLE public.quotes TO authenticated;
