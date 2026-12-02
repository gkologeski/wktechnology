import type postgres from "postgres";
import { readFileSync } from "node:fs";
import { db, W, B, U, R, setupQuoteIssuerFixture } from "./quote-legal-entity-write";
export { db, W, B, U, stopQuoteIssuerFixture } from "./quote-legal-entity-write";
const P = "10000000-0000-4000-8000-000000000003";
const SET = "40000000-0000-4000-8000-000000000001";
const FOREIGN_SET = "40000000-0000-4000-8000-000000000002";
export const L = [1, 2, 3].map((i) => `81000000-0000-4000-8000-00000000000${i}`);
export const C = [1, 2].map((i) => `82000000-0000-4000-8000-00000000000${i}`);
export const Q = [1, 2, 3].map((i) => `83000000-0000-4000-8000-00000000000${i}`);
export const A = [1, 2, 3, 4, 5].map((i) => `84000000-0000-4000-8000-00000000000${i}`);
const path = "drizzle/migrations/0525_qualification_subject_authorization.sql";

export async function setupQualificationSubject() {
  await setupQuoteIssuerFixture();
  await db.unsafe(`CREATE TABLE prospecting_questionnaires(id uuid PRIMARY KEY,workspace_id uuid,owner_id uuid,assigned_to uuid);
    CREATE TABLE prospecting_qualifications(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),workspace_id uuid,owner_id uuid,entity text,entity_id uuid,questionnaire_id uuid REFERENCES prospecting_questionnaires(id),decision text DEFAULT 'pending');
    GRANT SELECT(id,workspace_id,owner_id,assigned_to) ON leads,contacts,prospecting_questionnaires TO authenticated;
    GRANT SELECT,INSERT,UPDATE,DELETE ON prospecting_qualifications TO authenticated;
    ALTER TABLE prospecting_questionnaires OWNER TO postgres;
    ALTER TABLE prospecting_qualifications OWNER TO postgres;`);
  const activation = readFileSync("drizzle/migrations/0223_order4_sales_activate.sql", "utf8");
  const preparation = readFileSync("drizzle/migrations/0222_order4_sales_prepare.sql", "utf8");
  for (const table of [
    "leads",
    "contacts",
    "prospecting_questionnaires",
    "prospecting_qualifications",
  ]) {
    await db.unsafe(`ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY`);
    const policies = activation
      .split("\n")
      .filter(
        (line) => line.startsWith("CREATE POLICY sales_") && line.includes(`ON public."${table}" `),
      );
    if (policies.length !== 4) throw Error("Missing production subject policies: " + table);
    await db.unsafe(policies.join("\n"));
    if (table.startsWith("prospecting_")) {
      const catalog = preparation
        .split("\n")
        .find((line) =>
          line.startsWith(`INSERT INTO public.sales_resource_catalog VALUES('${table}'`),
        );
      if (!catalog) throw Error("Missing production subject catalog: " + table);
      await db.unsafe(catalog);
    }
  }
  await db`insert into workspace_members(workspace_id,user_id) values(${W},${P})`;
  await db`insert into permission_sets(id,workspace_id,module) values(${FOREIGN_SET},${B},'techsales')`;
  await db`insert into user_permission_sets(user_id,set_id,workspace_id,owner_id) values(${U},${FOREIGN_SET},${B},${U})`;
  const catalog = JSON.parse(readFileSync("docs/security/permission-key-catalog.json", "utf8"))
    .keys as string[];
  for (const key of catalog.filter((key) =>
    [
      "techsales.prospecting_qualifications.",
      "techsales.prospecting_questionnaires.view.",
      "techsales.leads.view.",
      "techsales.contacts.view.",
    ].some((prefix) => key.startsWith(prefix)),
  ))
    await db`insert into permissions(key) values(${key}) on conflict do nothing`;
  for (let i = 0; i < L.length; i++)
    await db`insert into leads(id,workspace_id,owner_id) values(${L[i]},${i === 2 ? B : W},${i === 1 ? P : U})`;
  for (let i = 0; i < C.length; i++)
    await db`insert into contacts(id,workspace_id,owner_id) values(${C[i]},${i === 1 ? B : W},${U})`;
  for (let i = 0; i < Q.length; i++)
    await db`insert into prospecting_questionnaires(id,workspace_id,owner_id) values(${Q[i]},${i === 1 ? B : W},${i === 2 ? P : U})`;
  const rows = [
    [A[0], "lead", L[0], Q[0]],
    [A[1], "lead", L[1], Q[0]],
    [A[2], "lead", L[2], Q[0]],
    [A[3], "lead", L[0], Q[1]],
    [A[4], "contact", C[0], Q[0]],
  ];
  for (const [id, entity, subject, questionnaire] of rows)
    await db`insert into prospecting_qualifications(id,workspace_id,owner_id,entity,entity_id,questionnaire_id) values(${id},${W},${U},${entity},${subject},${questionnaire})`;
}

type Options = {
  missing?: boolean;
  deny?: boolean;
  inactive?: boolean;
  foreign?: boolean;
  baseline?: boolean;
  subjectOwn?: boolean;
  questionnaireOwn?: boolean;
  readOnly?: boolean;
};
export async function qualificationSubject(
  fn: (tx: postgres.TransactionSql) => Promise<void>,
  options: Options = {},
) {
  const rollback = new Error("fixture rollback");
  try {
    await db.begin(async (tx) => {
      if (!options.baseline) {
        await tx`set local role postgres`;
        await tx.unsafe(readFileSync(path, "utf8"));
        await tx`reset role`;
      }
      const keys = [
        `techsales.leads.view.${options.subjectOwn ? "own" : "workspace"}`,
        `techsales.contacts.view.${options.subjectOwn ? "own" : "workspace"}`,
        `techsales.prospecting_questionnaires.view.${options.questionnaireOwn ? "own" : "workspace"}`,
      ];
      if (!options.missing)
        for (const action of ["view", "create", "update", "delete"])
          keys.push(`techsales.prospecting_qualifications.${action}.workspace`);
      for (const key of keys) {
        await tx`insert into permission_set_items(set_id,permission_key) values(${options.foreign ? FOREIGN_SET : SET},${key})`;
        if (options.deny && key.startsWith("techsales.prospecting_qualifications."))
          await tx`insert into job_role_permission_overrides(workspace_id,role_id,permission_key,effect) values(${W},${R},${key},'deny')`;
      }
      if (options.foreign) await tx`update profiles set active_workspace_id=${B} where id=${U}`;
      if (options.inactive)
        await tx`update workspace_members set status='inactive',role='admin' where workspace_id=${W} and user_id=${U}`;
      if (options.readOnly)
        await tx`insert into view_as_sessions(session_id,mode) values(${A[0]},'role')`;
      await tx`select set_config('request.jwt.claims',${JSON.stringify({ sub: U, role: "authenticated", ...(options.readOnly ? { session_id: A[0] } : {}) })},true)`;
      await tx`set local role authenticated`;
      await fn(tx);
      throw rollback;
    });
  } catch (error) {
    if (error !== rollback) throw error;
  }
}
