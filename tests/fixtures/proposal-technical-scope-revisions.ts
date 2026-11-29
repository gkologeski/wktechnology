// Disposable PostgreSQL only, using the real commercial/technical guards together.
import { readFileSync } from "node:fs";
import { createTechnicalScopeFixture, sourceFunction } from "./technical-scope-notifications";

export async function createProposalTechnicalScopeFixture(
  options: { applyRevisions?: boolean } = {},
) {
  const f = await createTechnicalScopeFixture();
  try {
    await f.db.unsafe(`
      CREATE SCHEMA extensions;CREATE EXTENSION pgcrypto WITH SCHEMA extensions;GRANT USAGE ON SCHEMA extensions TO authenticated;
      ALTER TABLE proposals ADD COLUMN design_json jsonb,ADD COLUMN expires_at timestamptz,ADD COLUMN legal_entity_id uuid,ADD COLUMN proposal_template_id uuid,ADD COLUMN esign_document_id uuid,ADD COLUMN installments_count integer,ADD COLUMN installments_due_day integer,ADD COLUMN validity_days integer,ADD COLUMN payment_method text,ADD COLUMN payment_notes text,ADD COLUMN payment_terms jsonb,ADD COLUMN updated_at timestamptz DEFAULT now();
      ALTER TABLE quote_line_items ADD CONSTRAINT fixture_quote_items_parent_fk FOREIGN KEY(quote_id) REFERENCES quotes(id);
      ALTER TABLE deal_line_items ADD CONSTRAINT fixture_deal_items_parent_fk FOREIGN KEY(deal_id) REFERENCES deals(id);
      ALTER TABLE companies ADD COLUMN legal_name text,ADD COLUMN trade_name text;
      CREATE TABLE proposal_templates(id uuid,workspace_id uuid);
      CREATE TABLE esign_documents(id uuid,workspace_id uuid);
      CREATE TABLE proposal_approvals(proposal_id uuid,status text,reviewer_id uuid,requested_by uuid,review_version integer);
      GRANT SELECT ON proposal_approvals TO authenticated;
      CREATE TABLE proposal_document_versions(proposal_id uuid,version integer,workspace_id uuid,document jsonb,PRIMARY KEY(proposal_id,version));
      GRANT SELECT,INSERT,UPDATE ON proposals TO authenticated;
      CREATE POLICY proposal_insert ON proposals FOR INSERT TO authenticated WITH CHECK(sales_context_access((SELECT sales_access_context()),workspace_id,'techsales.proposals','create',ARRAY[coalesce(assigned_to,owner_id)]));
      CREATE POLICY proposal_publish ON proposals FOR UPDATE TO authenticated USING(sales_context_access((SELECT sales_access_context()),workspace_id,'techsales.proposal_send','manage',ARRAY[coalesce(assigned_to,owner_id)]))WITH CHECK(sales_context_access((SELECT sales_access_context()),workspace_id,'techsales.proposal_send','manage',ARRAY[coalesce(assigned_to,owner_id)]));
      CREATE POLICY proposal_update ON proposals FOR UPDATE TO authenticated USING(sales_context_access((SELECT sales_access_context()),workspace_id,'techsales.proposals','update',ARRAY[coalesce(assigned_to,owner_id)])) WITH CHECK(sales_context_access((SELECT sales_access_context()),workspace_id,'techsales.proposals','update',ARRAY[coalesce(assigned_to,owner_id)]));
    `);
    for (const [file, name] of [
      ["0491_proposal_service_scope_atomic", "sales_proposal_guard"],
      ["0491_proposal_service_scope_atomic", "proposal_service_scope_guard"],
      ["0491_proposal_service_scope_atomic", "proposal_source_visibility_guard"],
      ["0491_proposal_service_scope_atomic", "capture_proposal_document_version"],
      ["0494_technical_scope_followups", "sales_row_guard"],
      ["0222_order4_sales_prepare", "sales_area_authorize"],
      ["0223_order4_sales_activate", "proposal_publish_with_esign"],
    ])
      await f.db.unsafe(sourceFunction("drizzle/migrations/" + file + ".sql", name));
    await f.db.unsafe(`
      CREATE TRIGGER zzzx_proposal_source_visibility BEFORE INSERT OR UPDATE ON proposals FOR EACH ROW EXECUTE FUNCTION proposal_source_visibility_guard();
      CREATE TRIGGER zzzy_proposal_service_scope BEFORE INSERT OR UPDATE ON proposals FOR EACH ROW EXECUTE FUNCTION proposal_service_scope_guard();
      CREATE TRIGGER zzzz_sales_proposal BEFORE INSERT OR UPDATE ON proposals FOR EACH ROW EXECUTE FUNCTION sales_proposal_guard();
      CREATE TRIGGER zzzz_sales_structure BEFORE INSERT OR UPDATE ON proposals FOR EACH ROW EXECUTE FUNCTION sales_row_guard('[{"column":"deal_id","table":"deals","reference":"id"},{"column":"quote_id","table":"quotes","reference":"id"}]');
      CREATE TRIGGER proposal_snapshot AFTER INSERT OR UPDATE ON proposals FOR EACH ROW EXECUTE FUNCTION capture_proposal_document_version();
      ALTER SCHEMA extensions OWNER TO technical_scope_migrator;
      GRANT USAGE ON SCHEMA extensions TO technical_scope_migrator;
      ALTER TABLE proposal_document_versions OWNER TO technical_scope_migrator;
      ALTER TABLE proposal_approvals OWNER TO technical_scope_migrator;
      DO $$DECLARE f regprocedure;BEGIN FOR f IN SELECT p.oid::regprocedure FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname IN('sales_proposal_guard','proposal_service_scope_guard','proposal_source_visibility_guard','capture_proposal_document_version','sales_row_guard') LOOP EXECUTE format('ALTER FUNCTION %s OWNER TO technical_scope_migrator',f);END LOOP;END $$;
      CREATE ROLE sandbox_exec NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
      ALTER DEFAULT PRIVILEGES FOR ROLE technical_scope_migrator IN SCHEMA public GRANT SELECT,INSERT ON TABLES TO sandbox_exec;
      ALTER DEFAULT PRIVILEGES FOR ROLE technical_scope_migrator IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO anon,authenticated,service_role;
      SET ROLE technical_scope_migrator;
    `);
    if (options.applyRevisions !== false)
      await f.db.unsafe(
        readFileSync("drizzle/migrations/0496_proposal_technical_scope_authorship.sql", "utf8"),
      );
    await f.db.unsafe("RESET ROLE");
    // Mirror production's explicit proposal column ACLs; its public capability
    // token is not a caller-readable or caller-writable column.
    await f.db.unsafe(`REVOKE SELECT,INSERT,UPDATE ON proposals FROM authenticated;
    DO $$DECLARE columns text;BEGIN
      SELECT string_agg(quote_ident(attname),',') INTO columns FROM pg_attribute WHERE attrelid='proposals'::regclass AND attnum>0 AND NOT attisdropped AND attname<>'public_token';
      EXECUTE format('GRANT SELECT(%s),INSERT(%s),UPDATE(%s) ON proposals TO authenticated',columns,columns,columns);
    END $$;`);
    await f.db`insert into job_role_permission_overrides(workspace_id,role_id,permission_key,effect)values(${f.ids.W},${f.ids.R},'techsales.proposals.update.own','grant'),(${f.ids.W},${f.ids.R},'techsales.proposal_send.manage.own','grant'),(${f.ids.W},${f.ids.R},'techsales.proposal_send.view.own','grant')`;
    return f;
  } catch (error) {
    await f.close();
    throw error;
  }
}
