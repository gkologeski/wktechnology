import { readFileSync } from "node:fs";
import { setupProjectReferencesFixture, db, sourceFunction } from "./project-references-postgres";

export let originBefore: Record<string, unknown>;
export async function setupProjectOriginFixture() {
  await setupProjectReferencesFixture();
  await db.unsafe(`
    ALTER TABLE projects ADD COLUMN origin text, ADD COLUMN metadata jsonb DEFAULT '{}', ADD COLUMN delivery_group_key text,
      ADD COLUMN source_line_item_id uuid, ADD COLUMN planned_hours numeric;
    ALTER TABLE project_deal_links ADD COLUMN delivery_group_key text;
    ALTER TABLE deals ADD COLUMN name text, ADD COLUMN pipeline_id uuid, ADD COLUMN stage_id text, ADD COLUMN stage text, ADD COLUMN closed_at timestamptz;
    ALTER TABLE contacts ADD COLUMN first_name text, ADD COLUMN last_name text;
    ALTER TABLE profiles ADD COLUMN full_name text;
    CREATE TABLE pipelines(id uuid,stages jsonb);
    CREATE TABLE deal_line_items(id uuid,name text,quantity numeric,unit text);
    CREATE TABLE deal_delivery_events(id uuid,kind text,created_at timestamptz,needs_review boolean,resolved_at timestamptz,project_id uuid,deal_id uuid);
    -- Audited platform helper: delegates to the production effective-permission resolver.
    CREATE FUNCTION public.user_has_permission(_user_id uuid,_workspace_id uuid,_permission_key text)
      RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
      SELECT EXISTS(SELECT 1 FROM public.user_effective_permissions(_user_id,_workspace_id) k WHERE k=_permission_key) $$;
    -- No CRM links are seeded. Fail closed for that unrelated legacy boundary;
    -- project visibility and every hours/RLS decision below use production bodies.
    CREATE FUNCTION public.deal_visible_to_current_user(uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
  `);
  for (const name of [
    "deal_stage_type",
    "deal_delivery_is_active_member",
    "project_visible_to_current_user",
    "project_editable_by_current_user",
    "project_delivery_origin",
  ])
    await db.unsafe(
      sourceFunction("drizzle/migrations/0172_techprojects_cycle2_deal_delivery.sql", name),
    );
  await db.unsafe(
    "REVOKE ALL ON FUNCTION project_delivery_origin(uuid) FROM PUBLIC,anon; GRANT EXECUTE ON FUNCTION project_delivery_origin(uuid) TO authenticated;",
  );
  originBefore = (
    await db`select oid,proowner,proacl::text acl,prosecdef,provolatile,proconfig,prosrc from pg_proc where oid='project_delivery_origin(uuid)'::regprocedure`
  )[0];
  await db.unsafe(
    readFileSync("drizzle/migrations/0566_project_origin_hours_redaction.sql", "utf8"),
  );
}
