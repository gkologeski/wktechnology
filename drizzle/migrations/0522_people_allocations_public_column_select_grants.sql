-- Colunas públicas adicionadas após 0199_hr_private_fields_activation.sql em
-- tabelas com GRANT SELECT por coluna. Mantém as colunas privadas restritas
-- (people: cost_hour, monthly_cost, personal_doc, bank, bank_agency,
-- bank_account, pix_key, address; people_allocations: billable_rate, cost_rate)
-- e preserva o isolamento por RLS (hr_child_view / hr_view) sem acesso a anon.
GRANT SELECT (
  hiring_engagement_id,
  period_override_reason,
  lifecycle_request_id,
  lifecycle_predecessor_id
) ON TABLE public.people_allocations TO authenticated;

GRANT SELECT (
  hiring_legal_entity_id,
  legal_entity_id
) ON TABLE public.people TO authenticated;

NOTIFY pgrst, 'reload schema';