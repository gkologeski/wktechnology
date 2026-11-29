ALTER TABLE public.contacts
  ADD COLUMN IF NOT EXISTS enriched_at timestamptz;

GRANT SELECT (enriched_at), INSERT (enriched_at), UPDATE (enriched_at) ON public.contacts TO authenticated;
GRANT SELECT (enriched_at) ON public.contacts TO techerp_shared_fields;

CREATE INDEX IF NOT EXISTS idx_contacts_workspace_enriched_at
  ON public.contacts (workspace_id, enriched_at)
  WHERE deleted_at IS NULL AND enriched_at IS NOT NULL;

CREATE OR REPLACE VIEW public.shared_fields_contacts WITH (security_barrier = true) AS
 WITH field_policy AS MATERIALIZED (
         SELECT shared_field_context() -> 'rules'::text AS rules
        )
 SELECT b.id,
    b.owner_id,
    b.company_id,
    b.first_name,
    b.last_name,
        CASE
            WHEN ((m.rules -> 'techsales.contacts'::text) ->> 'email'::text) = ANY (ARRAY['hidden'::text, 'masked'::text]) THEN NULL::text
            ELSE b.email
        END AS email,
        CASE
            WHEN ((m.rules -> 'techsales.contacts'::text) ->> 'phone'::text) = ANY (ARRAY['hidden'::text, 'masked'::text]) THEN NULL::text
            ELSE b.phone
        END AS phone,
    b.job_title,
    b.notes,
    b.created_at,
    b.updated_at,
    b.score,
    b.label,
    b.marketing_status,
    b.legal_basis,
    b.consent_date,
    b.external_ids,
        CASE
            WHEN jsonb_path_exists(COALESCE(m.rules -> 'techsales.contacts'::text, '{}'::jsonb), '$.*?(@ == "hidden" || @ == "masked")'::jsonpath) THEN NULL::jsonb
            ELSE b.hs_raw
        END AS hs_raw,
        CASE
            WHEN ((m.rules -> 'techsales.contacts'::text) ->> 'mobile_phone'::text) = ANY (ARRAY['hidden'::text, 'masked'::text]) THEN NULL::text
            ELSE b.mobile_phone
        END AS mobile_phone,
    b.country,
    b.address,
    b.cep,
    b.city,
    b.state,
    b.website,
    b.company_name,
    b.lifecyclestage,
    b.hs_lead_status,
    b.hubspot_owner_id,
    b.hs_object_id,
    b.hs_createdate,
    b.hs_lastmodifieddate,
    b.linkedin_url,
    b.twitter_handle,
    b.custom_fields,
    b.portal_enabled,
    b.workspace_id,
    b.deleted_at,
    b.assigned_user_id,
    b.assigned_to,
        CASE
            WHEN (((m.rules -> 'techsales.contacts'::text) ->> 'phone'::text) = ANY (ARRAY['hidden'::text, 'masked'::text])) OR (((m.rules -> 'techsales.contacts'::text) ->> 'mobile_phone'::text) = ANY (ARRAY['hidden'::text, 'masked'::text])) THEN NULL::text
            ELSE b.whatsapp_e164
        END AS whatsapp_e164,
    b.cargo_resumido,
    b.area_atuacao,
    b.nivel_hierarquico,
    b.cargo_catalog_version,
    b.photo_url,
    b.photo_source,
    b.photo_updated_at,
    b.phone_ext,
        CASE
            WHEN ((m.rules -> 'techsales.contacts'::text) ->> 'phone'::text) = ANY (ARRAY['hidden'::text, 'masked'::text]) THEN NULL::text
            ELSE b.phone_digits
        END AS phone_digits,
        CASE
            WHEN ((m.rules -> 'techsales.contacts'::text) ->> 'mobile_phone'::text) = ANY (ARRAY['hidden'::text, 'masked'::text]) THEN NULL::text
            ELSE b.mobile_phone_digits
        END AS mobile_phone_digits,
        CASE
            WHEN (((m.rules -> 'techsales.contacts'::text) ->> 'phone'::text) = ANY (ARRAY['hidden'::text, 'masked'::text])) OR (((m.rules -> 'techsales.contacts'::text) ->> 'mobile_phone'::text) = ANY (ARRAY['hidden'::text, 'masked'::text])) THEN NULL::text
            ELSE b.whatsapp_digits
        END AS whatsapp_digits,
    b.audience,
    b.enriched_at
   FROM public.contacts b
     CROSS JOIN field_policy m;

ALTER TABLE public.contacts DISABLE TRIGGER trg_wf_events_contacts;
ALTER TABLE public.contacts DISABLE TRIGGER contacts_updated;
ALTER TABLE public.contacts DISABLE TRIGGER contacts_audit;
ALTER TABLE public.contacts DISABLE TRIGGER trg_audit_contacts;

WITH job_candidates AS (
  SELECT
    ej.id AS job_id,
    ej.finished_at,
    ej.started_at,
    ej.created_at,
    ej.succeeded,
    c.id AS contact_id,
    (c.email IS NOT NULL OR c.linkedin_url IS NOT NULL OR (c.first_name IS NOT NULL AND c.company_name IS NOT NULL)) AS has_signal
  FROM public.enrichment_jobs ej
  CROSS JOIN LATERAL jsonb_array_elements_text(coalesce(ej.scope->'ids', '[]'::jsonb)) AS s(id)
  JOIN public.contacts c ON c.id::text = s.id AND c.workspace_id = ej.workspace_id
  WHERE ej.kind = 'enrich'
    AND ej.entity = 'contact'
    AND ej.status IN ('done', 'partial')
    AND ej.succeeded > 0
),
job_exact_match AS (
  SELECT job_id
  FROM job_candidates
  GROUP BY job_id, succeeded
  HAVING count(*) FILTER (WHERE has_signal) = succeeded
),
historical_enrichment AS (
  SELECT eji.entity_id AS contact_id, max(eji.created_at) AS at
  FROM public.enrichment_job_items eji
  JOIN public.enrichment_jobs ej ON ej.id = eji.job_id
  WHERE ej.kind = 'enrich'
    AND ej.entity = 'contact'
    AND eji.status = 'ok'
    AND eji.entity_id IS NOT NULL
  GROUP BY eji.entity_id

  UNION ALL

  SELECT jc.contact_id, max(coalesce(jc.finished_at, jc.started_at, jc.created_at)) AS at
  FROM job_candidates jc
  JOIN job_exact_match m ON m.job_id = jc.job_id
  WHERE jc.has_signal
  GROUP BY jc.contact_id

  UNION ALL

  SELECT apr.entity_id AS contact_id, max(coalesce(apr.applied_at, apr.created_at)) AS at
  FROM public.apollo_phone_reveals apr
  WHERE apr.entity_type = 'contact'
    AND apr.status IN ('applied', 'empty')
    AND apr.entity_id IS NOT NULL
  GROUP BY apr.entity_id

  UNION ALL

  SELECT c.id AS contact_id, c.photo_updated_at AS at
  FROM public.contacts c
  WHERE c.photo_source = 'linkedin'
    AND c.photo_updated_at IS NOT NULL
),
resolved AS (
  SELECT contact_id, max(at) AS enriched_at
  FROM historical_enrichment
  GROUP BY contact_id
)
UPDATE public.contacts c
SET enriched_at = r.enriched_at
FROM resolved r
WHERE c.id = r.contact_id
  AND (c.enriched_at IS NULL OR c.enriched_at < r.enriched_at);

ALTER TABLE public.contacts ENABLE TRIGGER trg_audit_contacts;
ALTER TABLE public.contacts ENABLE TRIGGER contacts_audit;
ALTER TABLE public.contacts ENABLE TRIGGER contacts_updated;
ALTER TABLE public.contacts ENABLE TRIGGER trg_wf_events_contacts;