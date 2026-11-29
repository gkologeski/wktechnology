// Disposable schema only; authorization, projection, proof and delivery functions
// are loaded verbatim from production migrations, never replaced with permissive stubs.
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import type postgres from "postgres";
import { sourceFunction, type TechnicalScopeFixture } from "./technical-scope-notifications";
export async function serviceClaims(tx: postgres.TransactionSql) {
  await tx.unsafe("RESET ROLE");
  await tx`select set_config('request.jwt.claims','{"role":"service_role"}',true)`;
  await tx.unsafe("SET LOCAL ROLE service_role");
}
export async function grantTechnicalNotificationSetup(
  tx: postgres.TransactionSql,
  f: TechnicalScopeFixture,
) {
  const { W, R } = f.ids;
  for (const permission of [
    "techsales.technical_scope.assign.workspace",
    "system.workflows.view.workspace",
    "system.workflows.create.workspace",
    "system.workflows.update.workspace",
    "system.workflows.manage.workspace",
    "techsales.inbox.email.view.workspace",
    "techsales.inbox.email.create.workspace",
    "techsales.inbox.whatsapp.view.workspace",
    "techsales.inbox.whatsapp.create.workspace",
  ])
    await tx`insert into job_role_permission_overrides(workspace_id,role_id,permission_key,effect)values(${W},${R},${permission},'grant') on conflict(workspace_id,role_id,permission_key)do update set effect='grant'`;
}
export async function activateTechnicalNotifications(
  tx: postgres.TransactionSql,
  f: TechnicalScopeFixture,
) {
  return (
    await tx`select deal_technical_scope_notifications_activate(${f.ids.W}::uuid,${randomUUID()}::uuid) result`
  )[0].result;
}
export async function dispatchTechnicalOccurrence(
  tx: postgres.TransactionSql,
  f: TechnicalScopeFixture,
  request: string,
  key: string,
  occurrence?: string,
) {
  await serviceClaims(tx);
  const selected =
    await tx`select e.id event_id,e.after,w.id workflow_id,w.published_version,w.actions from workflow_events e join workflows w on w.workspace_id=e.workspace_id and w.entity=e.entity and w.trigger#>>'{notification_event,key}'=e.notification_event_key where e.entity_id=${request} and e.notification_event_key=${key}`;
  const rows = occurrence ? selected.filter((r) => r.after.occurrence_id === occurrence) : selected;
  if (rows.length !== 1) throw Error("Expected one proved occurrence and one published rule");
  const row = rows[0];
  let action = row.actions[0];
  let path = "1";
  if (action.type === "branch_if") {
    const urgent = row.after.urgent;
    action = urgent ? action.then[0] : action.else[0];
    path = urgent ? "1.then.1" : "1.else.1";
  }
  const run = (
    await tx`insert into workflow_runs(workspace_id,owner_id,workflow_id,event_id,entity,entity_id,status,is_test)values(${f.ids.W},${f.ids.U},${row.workflow_id},${row.event_id},'deal_technical_scope_requests',${request},'running',false) on conflict(workflow_id,event_id)do update set status='running' returning id`
  )[0].id;
  const result = (
    await tx`select notification_workflow_dispatch_v2(${row.workflow_id}::uuid,${run}::uuid,${row.published_version},'deal_technical_scope_requests',${request}::uuid,${tx.json(action.recipients)},${"FORGED_PRIVATE_TITLE"},${"FORGED_PRIVATE_BODY"},${path},${tx.json(action.delivery)}) result`
  )[0].result;
  const intent = (await tx`select id from notification_delivery_intents where run_id=${run}`)[0];
  return {
    result,
    intentId: intent?.id,
    runId: run,
    eventId: row.event_id,
    workflowId: row.workflow_id,
  };
}
export async function installTechnicalScopeNotificationBridge(
  f: TechnicalScopeFixture,
  options: { applyNotifications?: boolean } = {},
) {
  const db = f.db;
  await db.unsafe(readFileSync("tests/fixtures/technical-scope-notification-ledgers.sql", "utf8"));
  const load = async (file: string, name: string, rename?: string) => {
    let s = sourceFunction("drizzle/migrations/" + file + ".sql", name);
    if (rename) s = s.replace(name + "(", rename + "(");
    try {
      await db.unsafe(s);
    } catch (error) {
      throw new Error(`${file}/${name}: ${(error as Error).message}`);
    }
  };
  await load("0179_techprojects_cycle6_api_offline_ops", "techerp_api.leave");
  await load("0406_workflow_inbox_channel_foundation", "techerp_api.inbox_event_channel");
  await load(
    "0406_workflow_inbox_channel_foundation",
    "techerp_api.notification_business_category",
  );
  await load("0392_notification_center", "techerp_api.notification_center_category");
  await load("0392_notification_center", "techerp_api.notification_center_actor");
  await load(
    "0400_notification_finance",
    "techerp_api.notification_source_visible",
    "techerp_api.notification_source_visible_before_whatsapp",
  );
  await load(
    "0400_notification_finance",
    "techerp_api.notification_center_source_visible",
    "techerp_api.notification_center_source_visible_before_whatsapp",
  );
  await load("0411_inbox_visibility_oid_repair", "techerp_api.notification_source_visible");
  await load(
    "0431_inbox_central_center_caller_rls",
    "techerp_api.notification_center_source_visible",
  );
  await db.unsafe(
    "ALTER FUNCTION techerp_api.notification_source_visible_before_whatsapp(uuid,uuid,text,uuid) OWNER TO techerp_api_subject; ALTER FUNCTION techerp_api.notification_center_source_visible_before_whatsapp(uuid,uuid,text,uuid) OWNER TO techerp_api_subject; ALTER FUNCTION techerp_api.notification_source_visible(uuid,uuid,text,uuid) OWNER TO techerp_api_subject; ALTER FUNCTION techerp_api.notification_center_source_visible(uuid,uuid,text,uuid) OWNER TO techerp_api_subject",
  );
  await load("0416_inbox_static_notification_snapshot", "techerp_api.notification_source_snapshot");
  await load("0397_notification_sales_contracts", "techerp_api.notification_business_event_hash");
  await load(
    "0400_notification_finance",
    "techerp_api.notification_business_proof_current",
    "techerp_api.notification_business_proof_current_before_whatsapp",
  );
  await load("0423_inbox_central_proof_worker", "techerp_api.notification_business_proof_current");
  await load(
    "0400_notification_finance",
    "public.notification_business_event_check",
    "public.notification_business_event_check_before_inbox_channels",
  );
  await load("0408_workflow_inbox_proof_execution", "public.notification_business_event_check");
  await load("0400_notification_finance", "techerp_api.notification_business_run_key");
  await load("0397_notification_sales_contracts", "techerp_api.notification_business_event_guard");
  await load(
    "0400_notification_finance",
    "techerp_api.sales_worker_check",
    "techerp_api.sales_worker_check_before_inbox_channels",
  );
  await db.unsafe(
    "ALTER FUNCTION techerp_api.sales_worker_check_before_inbox_channels(text,uuid,uuid,uuid,jsonb) OWNER TO techerp_api_subject",
  );
  await load("0423_inbox_central_proof_worker", "techerp_api.inbox_configuration_current");
  await load("0399_notification_hire_people", "techerp_api.notification_hr_actions_valid");
  await load("0400_notification_finance", "techerp_api.notification_finance_actions_valid");
  await load("0423_inbox_central_proof_worker", "techerp_api.sales_worker_check");
  await load("0222_order4_sales_prepare", "public.sales_worker_authorize");
  await load("0393_notification_deliveries", "techerp_api.notification_transport_allowed");
  await load("0399_notification_hire_people", "techerp_api.notification_people_recipient");
  await load("0400_notification_finance", "techerp_api.notification_center_capture");
  await load("0400_notification_finance", "techerp_api.notification_center_module");
  await load("0400_notification_finance", "public.sales_event_reference_access");
  await load("0399_notification_hire_people", "techerp_api.notification_hr_notice_visible");
  await load("0399_notification_hire_people", "public.notification_center_visible");
  await load("0394_notification_center_live", "techerp_api.notification_center_source_module");
  await load("0408_workflow_inbox_proof_execution", "techerp_api.notification_business_module");
  // Reproduce the literal additive 0405 context/module changes before the new extension.
  await db.unsafe(
    `DO $$DECLARE d text;BEGIN d:=pg_get_functiondef('techerp_api.notification_center_capture()'::regprocedure);EXECUTE replace(d,'ELSIF t IN(''leads''','ELSIF t IN(''whatsapp_messages'',''leads''');d:=pg_get_functiondef('techerp_api.notification_center_module(text)'::regprocedure);EXECUTE replace(d,'WHEN p_table IN(''leads''','WHEN p_table IN(''whatsapp_messages'',''leads''');END $$;`,
  );
  await load("0395_notification_slack", "techerp_api.notification_slack_actions");
  for (const name of [
    "techerp_api.notification_followup_event",
    "techerp_api.notification_schedule_delivery_valid",
    "techerp_api.notification_schedule_config",
    "techerp_api.notification_schedule_step",
    "techerp_api.notification_schedule_source_current",
    "techerp_api.notification_followup_child_current",
    "techerp_api.notification_schedule_capture",
    "techerp_api.notification_intent_context",
  ])
    await load("0401_notification_scheduling", name);
  await load("0397_notification_sales_contracts", "public.notification_event_inapp");
  await load("0405_workflow_whatsapp_received", "techerp_api.notification_whatsapp_href");
  await load("0399_notification_hire_people", "techerp_api.notification_hr_href");
  await load("0400_notification_finance", "techerp_api.notification_finance_fiscal_href");
  await load("0398_notification_projects", "techerp_api.notification_project_milestone_href");
  await load("0415_inbox_recipient_guards", "techerp_api.notification_inbox_existing_inapp");
  await load("0399_notification_hire_people", "techerp_api.notification_people_existing_inapp");
  await load("0400_notification_finance", "public.notification_center_lookup");
  await load("0417_inbox_inapp_current_dispatch", "public.notification_workflow_dispatch");
  await load("0418_inbox_external_current_dispatch", "public.notification_workflow_dispatch_v2");
  await load("0223_order4_sales_activate", "public.sales_live_workflow_guard");
  await db.unsafe(
    `CREATE TRIGGER zzzz_sales_live_workflow BEFORE INSERT OR UPDATE ON workflows FOR EACH ROW EXECUTE FUNCTION public.sales_live_workflow_guard();CREATE TRIGGER notification_business_guard BEFORE INSERT OR UPDATE OR DELETE ON workflow_events FOR EACH ROW EXECUTE FUNCTION techerp_api.notification_business_event_guard();CREATE TRIGGER notification_center_capture AFTER INSERT ON notifications FOR EACH ROW EXECUTE FUNCTION techerp_api.notification_center_capture();`,
  );
  await db.unsafe(
    `DO $$DECLARE f regprocedure;t regclass;BEGIN FOR f IN SELECT p.oid::regprocedure FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname IN('public','techerp_api') AND p.proowner='postgres'::regrole LOOP EXECUTE format('ALTER FUNCTION %s OWNER TO technical_scope_migrator',f);END LOOP;FOR t IN SELECT c.oid::regclass FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind='r' AND c.relowner='postgres'::regrole LOOP EXECUTE format('ALTER TABLE %s OWNER TO technical_scope_migrator',t);END LOOP;END $$;`,
  );
  const visibility = (
    await db`select p.oid::text id,p.proowner::text owner,p.proacl::text acl from pg_proc p where p.oid='techerp_api.notification_source_visible(uuid,uuid,text,uuid)'::regprocedure`
  )[0];
  if (options.applyNotifications === false) return { visibility };
  await db.unsafe(
    "GRANT techerp_api_subject TO technical_scope_migrator WITH ADMIN OPTION; SET ROLE technical_scope_migrator",
  );
  try {
    await db.unsafe(
      readFileSync("drizzle/migrations/0495_technical_scope_notifications.sql", "utf8"),
    );
  } finally {
    await db.unsafe("RESET ROLE");
  }
  return { visibility };
}
