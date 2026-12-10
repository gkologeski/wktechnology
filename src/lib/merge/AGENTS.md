# Merge

- Record merge (contacts/companies/leads/deals) runs only through `record_merge_apply`/`record_merge_undo` (generic single-column FK move logged in `record_merges`, secondary soft-deleted with `merged_into_id`); why: one audited transaction with 30-day undo instead of per-screen merge code.
