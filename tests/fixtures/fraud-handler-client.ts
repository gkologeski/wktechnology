import type { SupabaseClient } from "@supabase/supabase-js";

type Row = Record<string, unknown>;
type Filter = { field: string; kind: "eq" | "neq" | "in"; value: unknown };
type Query = { table: string; action: string; filters: Filter[]; payload?: unknown };

/** State-derived RPC and scoped data fixture for real fraud handlers/helpers.
 * PostgreSQL/RLS coverage lives separately in fraud-permissions-postgres.test.ts. */
export function fraudHandlerClient() {
  const state = {
    actor: "actor",
    workspace: "workspace",
    active: true,
    readOnly: false,
    grants: new Set<string>(),
    denies: new Set<string>(),
    team: { peer: true } as Record<string, boolean>,
    hiddenCandidates: new Set(["unscanned"]),
    deleteError: false,
    zeroUpdate: false,
    revokeCandidateAfterFlagRead: false,
    queries: [] as Query[],
    rpcCalls: [] as Array<{ name: string; args: Record<string, unknown> }>,
    rows: {
      ats_candidates: [
        {
          id: "candidate-a",
          owner_id: "actor",
          workspace_id: "workspace",
          email: "same@example.test",
          phone: null,
          cv_parsed: {},
          full_name: "Candidate A",
        },
        {
          id: "candidate-b",
          owner_id: "peer",
          workspace_id: "workspace",
          email: "same@example.test",
          phone: null,
          cv_parsed: {},
          full_name: "Candidate B",
        },
        {
          id: "unscanned",
          owner_id: "actor",
          workspace_id: "workspace",
          email: "hidden@example.test",
          phone: null,
          cv_parsed: {},
          full_name: "Hidden",
        },
        {
          id: "foreign-candidate",
          owner_id: "actor",
          workspace_id: "foreign",
          email: "foreign@example.test",
          phone: null,
          cv_parsed: {},
          full_name: "Foreign",
        },
      ],
      ats_candidate_flags: [
        {
          id: "own-flag",
          owner_id: "actor",
          workspace_id: "workspace",
          candidate_id: "candidate-a",
          kind: "duplicate_email",
        },
        {
          id: "peer-flag",
          owner_id: "peer",
          workspace_id: "workspace",
          candidate_id: "candidate-b",
          kind: "duplicate_email",
        },
        {
          id: "manual-flag",
          owner_id: "actor",
          workspace_id: "workspace",
          candidate_id: "candidate-a",
          kind: "manual",
        },
        {
          id: "unscanned-flag",
          owner_id: "actor",
          workspace_id: "workspace",
          candidate_id: "unscanned",
          kind: "duplicate_email",
        },
        {
          id: "foreign-flag",
          owner_id: "actor",
          workspace_id: "foreign",
          candidate_id: "foreign-candidate",
          kind: "duplicate_email",
        },
      ],
    } as Record<string, Row[]>,
  };
  for (const action of ["view", "create", "update", "delete"])
    state.grants.add(`techhire.fraud_flags.${action}.workspace`);
  state.grants.add("techhire.candidates.view.workspace");
  const effective = (key: string) =>
    state.active && state.grants.has(key) && !state.denies.has(key);
  const candidateVisible = (id: unknown) => {
    const row = state.rows.ats_candidates.find((r) => r.id === id);
    return Boolean(
      row &&
      state.active &&
      row.workspace_id === state.workspace &&
      !state.hiddenCandidates.has(String(id)) &&
      (effective("techhire.candidates.view.workspace") ||
        (row.owner_id === state.actor && effective("techhire.candidates.view.own"))),
    );
  };
  const client = {
    async rpc(name: string, args: Record<string, unknown> = {}) {
      state.rpcCalls.push({ name, args });
      if (name === "work_access_context")
        return {
          data: state.active
            ? {
                actor: state.actor,
                workspace: state.workspace,
                keys: Object.fromEntries(
                  [...state.grants].filter(effective).map((key) => [key, true]),
                ),
                team: state.team,
                read_only: state.readOnly,
              }
            : {},
          error: null,
        };
      if (name === "hr_record_access")
        return {
          data:
            args._resource === "candidates" &&
            args._action === "view" &&
            candidateVisible(args._id),
          error: null,
        };
      throw Error("Unexpected fraud RPC: " + name);
    },
    from(table: string) {
      const query: Query = { table, action: "select", filters: [] };
      state.queries.push(query);
      let single = false;
      let count = Number.POSITIVE_INFINITY;
      const matches = (row: Row) =>
        query.filters.every((f) =>
          f.kind === "eq"
            ? row[f.field] === f.value
            : f.kind === "neq"
              ? row[f.field] !== f.value
              : (f.value as unknown[]).includes(row[f.field]),
        );
      const execute = () => {
        let rows = (state.rows[table] ?? []).filter(matches);
        if (query.action === "select")
          rows = rows.filter((row) =>
            table === "ats_candidates"
              ? candidateVisible(row.id)
              : candidateVisible(row.candidate_id),
          );
        if (
          query.action === "select" &&
          table === "ats_candidate_flags" &&
          single &&
          state.revokeCandidateAfterFlagRead
        )
          state.grants.delete("techhire.candidates.view.workspace");
        rows = rows.slice(0, count);
        if (query.action === "delete") {
          if (state.deleteError) return { data: null, error: { message: "delete failed" } };
          state.rows[table] = state.rows[table].filter((row) => !rows.includes(row));
        } else if (query.action === "insert") {
          rows = (query.payload as Row[]).map((row, index) => ({
            id: "generated-" + index,
            ...row,
          }));
          state.rows[table].push(...rows);
        } else if (query.action === "update") {
          if (state.zeroUpdate) rows = [];
          for (const row of rows) Object.assign(row, query.payload);
        }
        return { data: single ? (rows[0] ?? null) : rows, error: null };
      };
      const builder = {
        select() {
          return builder;
        },
        eq(field: string, value: unknown) {
          query.filters.push({ field, kind: "eq", value });
          return builder;
        },
        neq(field: string, value: unknown) {
          query.filters.push({ field, kind: "neq", value });
          return builder;
        },
        in(field: string, value: unknown[]) {
          query.filters.push({ field, kind: "in", value });
          return builder;
        },
        order() {
          return builder;
        },
        limit(value: number) {
          count = value;
          return builder;
        },
        delete() {
          query.action = "delete";
          return builder;
        },
        insert(payload: unknown) {
          query.action = "insert";
          query.payload = payload;
          return builder;
        },
        update(payload: unknown) {
          query.action = "update";
          query.payload = payload;
          return builder;
        },
        maybeSingle() {
          single = true;
          return builder;
        },
        then(resolve: (value: unknown) => unknown, reject: (error: unknown) => unknown) {
          return Promise.resolve(execute()).then(resolve, reject);
        },
      };
      return builder;
    },
  };
  return { state, client: client as unknown as SupabaseClient };
}
