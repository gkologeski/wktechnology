import type postgres from "postgres";
import { readFileSync } from "node:fs";
import {
  db,
  W,
  B,
  U,
  R,
  setupQuoteIssuerFixture,
  sourceFunction,
} from "./quote-legal-entity-write";

export { db, W, B, U, stopQuoteIssuerFixture } from "./quote-legal-entity-write";
export const P = "10000000-0000-4000-8000-000000000003";
export const N = "10000000-0000-4000-8000-000000000004";
const SET = "40000000-0000-4000-8000-000000000001";
const FOREIGN_SET = "40000000-0000-4000-8000-000000000002";
const GROUP = "30000000-0000-4000-8000-000000000001";
export const C = [1, 2, 3, 4].map((i) => `80000000-0000-4000-8000-00000000000${i}`);
export const F = [1, 2, 3, 4, 5].map((i) => `90000000-0000-4000-8000-00000000000${i}`);
const migration = "drizzle/migrations/0524_ats_fraud_flag_authorization.sql";

export async function setupFraudFixture() {
  await setupQuoteIssuerFixture();
  await db.unsafe(`CREATE TABLE ats_candidates(id uuid PRIMARY KEY,workspace_id uuid,owner_id uuid,assigned_to uuid);
    CREATE TABLE ats_candidate_flags(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),workspace_id uuid,owner_id uuid NOT NULL,candidate_id uuid NOT NULL REFERENCES ats_candidates(id),kind text DEFAULT 'manual',details jsonb DEFAULT '{}',resolved boolean DEFAULT false);
    GRANT SELECT ON ats_candidates TO authenticated;
    GRANT SELECT,INSERT,UPDATE,DELETE ON ats_candidate_flags TO authenticated;
    ALTER TABLE ats_candidates ENABLE ROW LEVEL SECURITY;
    ALTER TABLE ats_candidate_flags ENABLE ROW LEVEL SECURITY;
    ALTER TABLE ats_candidates OWNER TO postgres;
    ALTER TABLE ats_candidate_flags OWNER TO postgres;`);
  for (const [file, name] of [
    ["0031_workspace_members_status_inactive", "current_user_workspaces"],
    [
      "supabase/migrations/20260702201807_dbc392d9-6c74-4c4e-a34f-e3949206f95f.sql",
      "user_has_permission",
    ],
    ["0193_hr_action_scope_alignment", "hr_team_contains"],
    ["0195_people_resource_actions", "hr_scope_permission"],
    ["0202_application_action_scope", "hr_record_access"],
  ])
    await db.unsafe(sourceFunction(file, name));
  await db.unsafe(`ALTER FUNCTION current_user_workspaces() OWNER TO postgres;
    ALTER FUNCTION user_has_permission(uuid,uuid,text) OWNER TO postgres;
    ALTER FUNCTION hr_team_contains(uuid,uuid[]) OWNER TO postgres;
    ALTER FUNCTION hr_scope_permission(uuid,text,text,boolean,boolean) OWNER TO postgres;
    ALTER FUNCTION hr_record_access(text,text,uuid) OWNER TO postgres;
    CREATE POLICY candidate_read ON ats_candidates FOR SELECT TO authenticated USING(hr_record_access('candidates','view',id));
    CREATE POLICY fixture_workspace_restrict ON ats_candidate_flags AS RESTRICTIVE FOR ALL TO authenticated USING(workspace_id IN(SELECT current_user_workspaces())) WITH CHECK(workspace_id IN(SELECT current_user_workspaces()));`);
  // Load the real legacy owner policy to prove the new migration removes its OR bypass.
  const old = readFileSync(
    "supabase/migrations/20260625140905_87005cc7-6d02-4e77-8d87-4aad2d8986f2.sql",
    "utf8",
  );
  const start = old.indexOf('CREATE POLICY "flags_owner_all"');
  if (start < 0) throw Error("Missing legacy fraud policy");
  await db.unsafe(old.slice(start, old.indexOf(";", start) + 1));
  await db`insert into workspace_members(workspace_id,user_id) values(${W},${P}),(${W},${N})`;
  await db`insert into user_groups(id,workspace_id) values(${GROUP},${W})`;
  await db`insert into user_group_members(group_id,user_id) values(${GROUP},${U}),(${GROUP},${P})`;
  await db`insert into permission_sets(id,workspace_id,module) values(${FOREIGN_SET},${B},'techhire')`;
  await db`insert into user_permission_sets(user_id,set_id,workspace_id,owner_id) values(${U},${FOREIGN_SET},${B},${U})`;
  const catalog = JSON.parse(readFileSync("docs/security/permission-key-catalog.json", "utf8"))
    .keys as string[];
  for (const key of catalog.filter(
    (k) => k.startsWith("techhire.fraud_flags.") || k.startsWith("techhire.candidates.view."),
  ))
    await db`insert into permissions(key) values(${key}) on conflict do nothing`;
  for (let i = 0; i < C.length; i++)
    await db`insert into ats_candidates(id,workspace_id,owner_id) values(${C[i]},${i === 3 ? B : W},${[U, P, N, U][i]})`;
  for (let i = 0; i < F.length; i++)
    await db`insert into ats_candidate_flags(id,workspace_id,owner_id,candidate_id) values(${F[i]},${i === 3 ? B : W},${[U, P, N, U, U][i]},${C[i === 4 ? 3 : i]})`;
}

type Options = {
  scope?: "own" | "team" | "workspace";
  missing?: boolean;
  deny?: boolean;
  inactive?: boolean;
  foreign?: boolean;
  candidateOwn?: boolean;
  readOnly?: boolean;
  baseline?: boolean;
};
export async function fraudSubject(
  fn: (tx: postgres.TransactionSql) => Promise<void>,
  options: Options = {},
) {
  const rollback = new Error("fixture rollback");
  try {
    await db.begin(async (tx) => {
      if (!options.baseline) {
        await tx`set local role postgres`;
        await tx.unsafe(readFileSync(migration, "utf8"));
        await tx`reset role`;
      }
      const keys = ["techhire.candidates.view." + (options.candidateOwn ? "own" : "workspace")];
      if (!options.missing)
        for (const action of ["view", "create", "update", "delete"]) {
          // create/delete only have own/workspace catalog entries.
          const scope =
            options.scope === "team" && ["create", "delete"].includes(action)
              ? "own"
              : (options.scope ?? "workspace");
          keys.push(`techhire.fraud_flags.${action}.${scope}`);
        }
      for (const key of keys) {
        await tx`insert into permission_set_items(set_id,permission_key) values(${options.foreign ? FOREIGN_SET : SET},${key})`;
        if (options.deny && key.startsWith("techhire.fraud_flags."))
          await tx`insert into job_role_permission_overrides(workspace_id,role_id,permission_key,effect) values(${W},${R},${key},'deny')`;
      }
      if (options.foreign) await tx`update profiles set active_workspace_id=${B} where id=${U}`;
      if (options.inactive)
        await tx`update workspace_members set status='inactive',role='admin' where workspace_id=${W} and user_id=${U}`;
      if (options.readOnly)
        await tx`insert into view_as_sessions(session_id,mode) values(${F[0]},'role')`;
      const claims = {
        sub: U,
        role: "authenticated",
        ...(options.readOnly ? { session_id: F[0] } : {}),
      };
      await tx`select set_config('request.jwt.claims',${JSON.stringify(claims)},true)`;
      await tx`set local role authenticated`;
      await fn(tx);
      throw rollback;
    });
  } catch (error) {
    if (error !== rollback) throw error;
  }
}
