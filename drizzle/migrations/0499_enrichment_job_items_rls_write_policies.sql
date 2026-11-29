GRANT SELECT, INSERT, UPDATE ON public.enrichment_job_items TO authenticated;
GRANT ALL ON public.enrichment_job_items TO service_role;

ALTER TABLE public.enrichment_job_items ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS sales_create ON public.enrichment_job_items;
CREATE POLICY sales_create ON public.enrichment_job_items
  FOR INSERT
  TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.enrichment_jobs parent_enrichment_jobs
      WHERE parent_enrichment_jobs.id = enrichment_job_items.job_id
        AND (
          (
            public.sales_context_access(
              (SELECT public.sales_policy_context('{system.hubspot_sync,techsales.prospecting_enrichment}'::text[])),
              parent_enrichment_jobs.workspace_id,
              CASE
                WHEN parent_enrichment_jobs.provider = 'hubspot' THEN 'system.hubspot_sync'
                ELSE 'techsales.prospecting_enrichment'
              END,
              'create',
              ARRAY[COALESCE(parent_enrichment_jobs.assigned_to, parent_enrichment_jobs.owner_id)]
            )
            AND public.sales_context_access(
              (SELECT public.sales_policy_context('{system.hubspot_sync,techsales.prospecting_enrichment}'::text[])),
              parent_enrichment_jobs.workspace_id,
              CASE
                WHEN parent_enrichment_jobs.provider = 'hubspot' THEN 'system.hubspot_sync'
                ELSE 'techsales.prospecting_enrichment'
              END,
              'view',
              ARRAY[COALESCE(parent_enrichment_jobs.assigned_to, parent_enrichment_jobs.owner_id)]
            )
          )
          OR (
            public.sales_context_access(
              (SELECT public.sales_policy_context('{system.hubspot_sync,techsales.prospecting_enrichment}'::text[])),
              parent_enrichment_jobs.workspace_id,
              CASE
                WHEN parent_enrichment_jobs.provider = 'hubspot' THEN 'system.hubspot_sync'
                ELSE 'techsales.prospecting_enrichment'
              END,
              'update',
              ARRAY[COALESCE(parent_enrichment_jobs.assigned_to, parent_enrichment_jobs.owner_id)]
            )
            AND public.sales_context_access(
              (SELECT public.sales_policy_context('{system.hubspot_sync,techsales.prospecting_enrichment}'::text[])),
              parent_enrichment_jobs.workspace_id,
              CASE
                WHEN parent_enrichment_jobs.provider = 'hubspot' THEN 'system.hubspot_sync'
                ELSE 'techsales.prospecting_enrichment'
              END,
              'view',
              ARRAY[COALESCE(parent_enrichment_jobs.assigned_to, parent_enrichment_jobs.owner_id)]
            )
          )
        )
    )
  );

DROP POLICY IF EXISTS sales_update ON public.enrichment_job_items;
CREATE POLICY sales_update ON public.enrichment_job_items
  FOR UPDATE
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.enrichment_jobs parent_enrichment_jobs
      WHERE parent_enrichment_jobs.id = enrichment_job_items.job_id
        AND public.sales_context_access(
          (SELECT public.sales_policy_context('{system.hubspot_sync,techsales.prospecting_enrichment}'::text[])),
          parent_enrichment_jobs.workspace_id,
          CASE
            WHEN parent_enrichment_jobs.provider = 'hubspot' THEN 'system.hubspot_sync'
            ELSE 'techsales.prospecting_enrichment'
          END,
          'update',
          ARRAY[COALESCE(parent_enrichment_jobs.assigned_to, parent_enrichment_jobs.owner_id)]
        )
        AND public.sales_context_access(
          (SELECT public.sales_policy_context('{system.hubspot_sync,techsales.prospecting_enrichment}'::text[])),
          parent_enrichment_jobs.workspace_id,
          CASE
            WHEN parent_enrichment_jobs.provider = 'hubspot' THEN 'system.hubspot_sync'
            ELSE 'techsales.prospecting_enrichment'
          END,
          'view',
          ARRAY[COALESCE(parent_enrichment_jobs.assigned_to, parent_enrichment_jobs.owner_id)]
        )
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.enrichment_jobs parent_enrichment_jobs
      WHERE parent_enrichment_jobs.id = enrichment_job_items.job_id
        AND public.sales_context_access(
          (SELECT public.sales_policy_context('{system.hubspot_sync,techsales.prospecting_enrichment}'::text[])),
          parent_enrichment_jobs.workspace_id,
          CASE
            WHEN parent_enrichment_jobs.provider = 'hubspot' THEN 'system.hubspot_sync'
            ELSE 'techsales.prospecting_enrichment'
          END,
          'update',
          ARRAY[COALESCE(parent_enrichment_jobs.assigned_to, parent_enrichment_jobs.owner_id)]
        )
        AND public.sales_context_access(
          (SELECT public.sales_policy_context('{system.hubspot_sync,techsales.prospecting_enrichment}'::text[])),
          parent_enrichment_jobs.workspace_id,
          CASE
            WHEN parent_enrichment_jobs.provider = 'hubspot' THEN 'system.hubspot_sync'
            ELSE 'techsales.prospecting_enrichment'
          END,
          'view',
          ARRAY[COALESCE(parent_enrichment_jobs.assigned_to, parent_enrichment_jobs.owner_id)]
        )
    )
  );

DROP POLICY IF EXISTS view_as_ro_ins ON public.enrichment_job_items;
CREATE POLICY view_as_ro_ins ON public.enrichment_job_items
  AS RESTRICTIVE
  FOR INSERT
  TO authenticated
  WITH CHECK (NOT public.is_read_only_view());

DROP POLICY IF EXISTS view_as_ro_upd ON public.enrichment_job_items;
CREATE POLICY view_as_ro_upd ON public.enrichment_job_items
  AS RESTRICTIVE
  FOR UPDATE
  TO authenticated
  USING (NOT public.is_read_only_view())
  WITH CHECK (NOT public.is_read_only_view());