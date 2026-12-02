import type { SupabaseClient } from "@supabase/supabase-js";
import { SALES_TABLE_RESOURCES } from "../../src/lib/access-control/sales-resources";
import { checkedMutationClient } from "../../src/lib/access-control/checked-mutation-client";

type Row = Record<string, unknown>;
type Mutation = { table: string; action: string; payload: Row; filters: Array<[string, unknown]> };

/** Handler fixture, not a PostgreSQL proof. It evaluates active membership,
 * selected tenant, grants/deny and ownership from independent subject state;
 * the production assertSalesArea/assertSalesRecord and checked writer run real. */
export function qualificationClient() {
  const state = {
    active: true,
    workspace: "workspace",
    actor: "actor",
    grants: new Set<string>(),
    denies: new Set<string>(),
    mutations: [] as Mutation[],
    rpcCalls: [] as Array<{ name: string; args: Record<string, unknown> }>,
    rows: {
      profiles: [{ id: "actor", active_workspace_id: "workspace" }],
      leads: [
        { id: "lead", workspace_id: "workspace", owner_id: "actor", pipeline_id: "pipeline" },
        { id: "other-lead", workspace_id: "workspace", owner_id: "peer" },
        { id: "foreign-lead", workspace_id: "foreign", owner_id: "actor" },
      ],
      contacts: [{ id: "contact", workspace_id: "workspace", owner_id: "actor" }],
      prospecting_qualifications: [
        {
          id: "qualification",
          workspace_id: "workspace",
          owner_id: "actor",
          questionnaire_id: "questionnaire",
          entity: "lead",
          entity_id: "lead",
        },
      ],
      prospecting_questionnaires: [
        {
          id: "questionnaire",
          workspace_id: "workspace",
          owner_id: "actor",
          scoring_enabled: false,
        },
      ],
      prospecting_questions: [],
      activities: [
        {
          id: "activity",
          workspace_id: "workspace",
          owner_id: "actor",
          type: "survey",
          related_lead_id: "lead",
        },
        {
          id: "wrong-activity",
          workspace_id: "workspace",
          owner_id: "actor",
          type: "survey",
          related_lead_id: "other-lead",
        },
      ],
      prospecting_queues: [
        {
          id: "queue",
          workspace_id: "workspace",
          owner_id: "actor",
          kind: "manual",
          entity: "lead",
          item_ids: ["lead"],
          nurture_cadence_id: "cadence",
        },
      ],
      prospecting_cadences: [
        {
          id: "cadence",
          workspace_id: "workspace",
          owner_id: "actor",
          name: "Cadência",
          enabled: true,
        },
      ],
      prospecting_enrollments: [],
      pipelines: [
        {
          id: "pipeline",
          workspace_id: "workspace",
          owner_id: "actor",
          entity: "lead",
          stages: [{ value: "nurturing" }],
        },
      ],
    } as Record<string, Row[]>,
  };
  for (const resource of [
    "techsales.prospecting_qualifications",
    "techsales.leads",
    "techsales.contacts",
    "techsales.prospecting_questionnaires",
    "techsales.activities",
    "techsales.prospecting_queue",
    "techsales.prospecting_cadences",
    "system.pipelines",
  ])
    for (const action of ["view", "create", "update"])
      state.grants.add(`${resource}.${action}.own`);
  const permitted = (resource: string, action: string, owner = state.actor) => {
    if (!state.active) return false;
    return ["workspace", ...(owner === state.actor ? ["own"] : [])].some((scope) => {
      const key = `${resource}.${action}.${scope}`;
      return state.grants.has(key) && !state.denies.has(key);
    });
  };
  const recordAllowed = (table: string, id: unknown, action: string) => {
    const row = state.rows[table]?.find((r) => r.id === id);
    const resource = SALES_TABLE_RESOURCES[table as keyof typeof SALES_TABLE_RESOURCES];
    return Boolean(
      row &&
      row.workspace_id === state.workspace &&
      resource &&
      permitted(resource, "view", String(row.assigned_to ?? row.owner_id)) &&
      permitted(resource, action, String(row.assigned_to ?? row.owner_id)),
    );
  };
  const raw = {
    async rpc(name: string, args: Record<string, unknown>) {
      state.rpcCalls.push({ name, args });
      if (name === "sales_record_access")
        return { data: recordAllowed(String(args.t), args.i, String(args.a)), error: null };
      if (name === "sales_area_authorize") {
        const allowed =
          permitted(String(args.r), "view") && permitted(String(args.r), String(args.a));
        return {
          data: allowed,
          error: allowed ? null : { code: "42501", message: "Área indisponível." },
        };
      }
      throw Error("Unexpected RPC: " + name);
    },
    from(table: string) {
      let action = "select";
      let payload: Row = {};
      const filters: Array<[string, unknown]> = [];
      let single = false;
      const execute = () => {
        let rows = state.rows[table] ?? [];
        rows = rows.filter((row) => filters.every(([field, value]) => row[field] === value));
        if (action !== "select") {
          const resource = SALES_TABLE_RESOURCES[table as keyof typeof SALES_TABLE_RESOURCES];
          const parent =
            table === "prospecting_enrollments"
              ? state.rows.prospecting_cadences.find((r) => r.id === payload.cadence_id)
              : null;
          const allowed =
            action === "insert"
              ? payload.workspace_id === state.workspace &&
                permitted(resource, "view", String(parent?.owner_id ?? payload.owner_id)) &&
                (permitted(resource, "create", String(parent?.owner_id ?? payload.owner_id)) ||
                  Boolean(parent && permitted(resource, "update", String(parent.owner_id))))
              : rows.every((row) => recordAllowed(table, row.id, "update"));
          if (!allowed) return { data: null, error: { code: "42501", message: "Mutation denied" } };
          state.mutations.push({ table, action, payload, filters });
          if (action === "insert") {
            const row = { id: "created-" + state.mutations.length, ...payload };
            (state.rows[table] ??= []).push(row);
            rows = [row];
          } else for (const row of rows) Object.assign(row, payload);
        }
        return { data: single ? (rows[0] ?? null) : rows, error: null };
      };
      const query = {
        select() {
          return query;
        },
        eq(field: string, value: unknown) {
          filters.push([field, value]);
          return query;
        },
        order() {
          return query;
        },
        update(value: Row) {
          action = "update";
          payload = value;
          return query;
        },
        insert(value: Row) {
          action = "insert";
          payload = value;
          return query;
        },
        maybeSingle() {
          single = true;
          return query;
        },
        single() {
          single = true;
          return query;
        },
        then(resolve: (value: unknown) => unknown, reject: (error: unknown) => unknown) {
          return Promise.resolve(execute()).then(resolve, reject);
        },
      };
      return query;
    },
  };
  return {
    state,
    client: checkedMutationClient(raw, { server: true }) as unknown as SupabaseClient,
  };
}
