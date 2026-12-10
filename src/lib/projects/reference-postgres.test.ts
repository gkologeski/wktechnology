import { afterAll, beforeAll, expect, it } from "vitest";
import type postgres from "postgres";
import { randomUUID } from "node:crypto";
import {
  setupProjectReferencesFixture,
  cleanupProjectReferencesFixture,
  db,
  W,
  B,
  U,
  O,
  R,
  P,
  P2,
  C,
  BUY,
  FOREIGN,
  OTHER,
  S,
  S2,
  L,
  COMPANY,
  LEGACY_LIST,
  LEGACY_TASK,
  keys,
} from "../../../tests/fixtures/project-references-postgres";

beforeAll(setupProjectReferencesFixture, 120000);
afterAll(cleanupProjectReferencesFixture, 30000);

async function subject(
  fn: (tx: postgres.TransactionSql) => Promise<void>,
  options: {
    missing?: string;
    deny?: string;
    foreign?: boolean;
    inactive?: boolean;
    readOnly?: boolean;
  } = {},
) {
  const rollback = Error("reference fixture rollback");
  try {
    await db.begin(async (tx) => {
      if (options.foreign) await tx`update profiles set active_workspace_id=${B} where id=${U}`;
      if (options.inactive)
        await tx`update workspace_members set status='inactive' where workspace_id=${W} and user_id=${U}`;
      for (const key of keys)
        if (key !== options.missing)
          await tx`insert into job_role_permission_overrides(workspace_id,role_id,permission_key,effect) values(${W},${R},${key},${key === options.deny ? "deny" : "grant"})`;
      if (options.deny) {
        const set = randomUUID();
        await tx`insert into permission_sets(id,workspace_id,module) values(${set},${W},'techprojects')`;
        await tx`insert into user_permission_sets(user_id,set_id,workspace_id) values(${U},${set},${W})`;
        await tx`insert into permission_set_items(set_id,permission_key) values(${set},${options.deny})`;
      }
      const session = randomUUID();
      if (options.readOnly)
        await tx`insert into view_as_sessions(session_id,mode) values(${session},'role')`;
      await tx`select set_config('request.jwt.claims',${JSON.stringify({ sub: U, role: "authenticated", session_id: session })},true)`;
      await tx`set local role authenticated`;
      await fn(tx);
      throw rollback;
    });
  } catch (e) {
    if (e !== rollback) throw e;
  }
}
const link = (tx: postgres.TransactionSql, contract = C, service: string | null = S) =>
  tx`select project_regularize_references(${P},${contract},${service},null,null)`;
it("references SQL allows an active authorized member without reading protected commercial or cost columns", () =>
  subject(async (tx) => {
    await link(tx);
    const rows = await tx`select contract_id,service_id from projects where id=${P}`;
    expect(rows[0]).toEqual({ contract_id: C, service_id: S });
    const events = await tx`select actor_id,before_links,after_links from project_reference_events`;
    expect(events).toHaveLength(1);
    expect(events[0].actor_id).toBe(U);
    expect(JSON.stringify(events)).not.toMatch(/12345|98765|PRIVATE_CUSTOMER/);
  }));
it("references SQL denies missing update permission for projects", () =>
  expect(
    subject(
      async (tx) => {
        await link(tx);
      },
      { missing: keys[1] },
    ),
  ).rejects.toMatchObject({ code: "42501" }));
it("references SQL makes explicit deny prevail over a granted permission set", () =>
  expect(
    subject(
      async (tx) => {
        await link(tx);
      },
      { deny: keys[1] },
    ),
  ).rejects.toMatchObject({ code: "42501" }));
it("references SQL denies another active selected workspace", () =>
  expect(
    subject(
      async (tx) => {
        await link(tx);
      },
      { foreign: true },
    ),
  ).rejects.toMatchObject({ code: "42501" }));
it("references SQL denies inactive membership", () =>
  expect(
    subject(
      async (tx) => {
        await link(tx);
      },
      { inactive: true },
    ),
  ).rejects.toMatchObject({ code: "42501" }));
it("references SQL denies read-only view-as sessions", () =>
  expect(
    subject(
      async (tx) => {
        await link(tx);
      },
      { readOnly: true },
    ),
  ).rejects.toMatchObject({ code: "42501" }));
it("references SQL rejects a purchase contract as the principal of a sale project", () =>
  expect(
    subject(async (tx) => {
      await link(tx, BUY, null);
    }),
  ).rejects.toMatchObject({ code: "23514" }));
it("references SQL rejects another canonical company", () =>
  expect(
    subject(async (tx) => {
      await link(tx, OTHER, null);
    }),
  ).rejects.toMatchObject({ code: "23514" }));
it("references SQL rejects a cross-workspace contract even with a visible project", () =>
  expect(
    subject(async (tx) => {
      await link(tx, FOREIGN, null);
    }),
  ).rejects.toMatchObject({ code: "42501" }));
it("references SQL rejects a service from a different contract and party role", () =>
  expect(
    subject(async (tx) => {
      await link(tx, C, S2);
    }),
  ).rejects.toMatchObject({ code: "23514" }));
it("references SQL rejects a stale preview without replacing its links", () =>
  expect(
    subject(async (tx) => {
      await link(tx);
      await link(tx);
    }),
  ).rejects.toMatchObject({ code: "40001" }));
it("references SQL cannot replace an established link even with current expected values", () =>
  expect(
    subject(async (tx) => {
      await link(tx);
      await tx`select project_regularize_references(${P},${OTHER},null,${C},${S})`;
    }),
  ).rejects.toMatchObject({ code: "23514" }));
it("list references SQL links an empty orphan and records an actor audit event", () =>
  subject(async (tx) => {
    await tx`select project_list_link_project(${L},${P})`;
    expect((await tx`select project_id from project_lists where id=${L}`)[0].project_id).toBe(P);
    expect((await tx`select resource from project_reference_events`)[0].resource).toBe(
      "techprojects.lists",
    );
  }));
it("list references SQL denies a missing update key", () =>
  expect(
    subject(
      async (tx) => {
        await tx`select project_list_link_project(${L},${P})`;
      },
      { missing: keys[3] },
    ),
  ).rejects.toMatchObject({ code: "42501" }));
it("list references SQL denies explicit deny despite granted set", () =>
  expect(
    subject(
      async (tx) => {
        await tx`select project_list_link_project(${L},${P})`;
      },
      { deny: keys[3] },
    ),
  ).rejects.toMatchObject({ code: "42501" }));
it("list references SQL denies a different active workspace", () =>
  expect(
    subject(
      async (tx) => {
        await tx`select project_list_link_project(${L},${P})`;
      },
      { foreign: true },
    ),
  ).rejects.toMatchObject({ code: "42501" }));
it("list references SQL denies inactive membership", () =>
  expect(
    subject(
      async (tx) => {
        await tx`select project_list_link_project(${L},${P})`;
      },
      { inactive: true },
    ),
  ).rejects.toMatchObject({ code: "42501" }));
it("list references SQL refuses reparenting instead of transferring tasks", () =>
  expect(
    subject(async (tx) => {
      await tx`select project_list_link_project(${L},${P})`;
      await tx`select project_list_link_project(${L},${P2})`;
    }),
  ).rejects.toMatchObject({ code: "23514" }));
it("list references SQL rejects a task whose project differs from its list", () =>
  expect(
    subject(async (tx) => {
      await tx`select project_list_link_project(${L},${P})`;
      await tx`insert into project_tasks(id,workspace_id,list_id,project_id) values(${randomUUID()},${W},${L},${P2})`;
    }),
  ).rejects.toMatchObject({ code: "23514" }));
it("references SQL audit cannot be forged or deleted by a user", () =>
  expect(
    subject(async (tx) => {
      await tx`delete from project_reference_events`;
    }),
  ).rejects.toMatchObject({ code: "42501" }));
it("references SQL denies anonymous RPC execution", async () => {
  const rows =
    await db`select has_function_privilege('anon','project_regularize_references(uuid,uuid,uuid,uuid,uuid)','execute') ok,has_function_privilege('anon','project_list_link_project(uuid,uuid)','execute') list_ok`;
  expect(rows[0]).toEqual({ ok: false, list_ok: false });
  const internal =
    await db`select proname,has_function_privilege('anon',oid,'execute') anon_exec,has_function_privilege('authenticated',oid,'execute') auth_exec from pg_proc where pronamespace='public'::regnamespace and proname in('project_reference_audit','project_reference_guard','project_list_reference_guard','project_task_list_reference_guard') order by proname`;
  expect(internal).toHaveLength(4);
  expect(internal.every((r) => !r.anon_exec && !r.auth_exec)).toBe(true);
});

it("list references SQL preserves historical inconsistent rows when their links are unchanged", () =>
  subject(async (tx) => {
    const before = (await tx`select * from project_tasks where id=${LEGACY_TASK}`)[0];
    await tx`update project_tasks set project_id=project_id,list_id=list_id where id=${LEGACY_TASK}`;
    expect((await tx`select * from project_tasks where id=${LEGACY_TASK}`)[0]).toEqual(before);
  }));

// New aggregate/module/party boundaries exercised under the actual effective-permission resolvers.
const HOURS = "techprojects.time_entries.view.workspace";
const FINANCE = "techfinance.entries.view.workspace";
it("project detail SQL aggregates every authorized entry beyond the API row ceiling", () =>
  subject(async (tx) => {
    await tx`set local role postgres`;
    await tx`insert into project_time_entries(workspace_id,project_id,user_id,hours,entry_date) select ${W},${P},${U},1,'2026-12-01'::date from generate_series(1,1501)`;
    await tx`insert into project_time_entries(workspace_id,project_id,user_id,hours,entry_date) values(${W},${P},${O},3,'2026-12-02')`;
    await tx`set local role authenticated`;
    const result = (await tx`select project_operational_hours(${P}) j`)[0].j;
    expect(result).toMatchObject({ hours: 1504, entries: 1502, scope: "workspace" });
  }));
it("project detail SQL denies totals without a time permission", () =>
  subject(
    async (tx) => {
      await expect(tx`select project_operational_hours(${P})`).rejects.toMatchObject({
        code: "42501",
      });
    },
    { missing: HOURS },
  ));
it("project detail SQL respects an explicit deny even with another grant source", () =>
  subject(
    async (tx) => {
      await expect(tx`select project_operational_hours(${P})`).rejects.toMatchObject({
        code: "42501",
      });
    },
    { deny: HOURS },
  ));
it("project detail SQL denies totals in another active workspace", () =>
  subject(
    async (tx) => {
      await expect(tx`select project_operational_hours(${P})`).rejects.toMatchObject({
        code: "42501",
      });
    },
    { foreign: true },
  ));
it("project detail SQL denies totals for an inactive member", () =>
  subject(
    async (tx) => {
      await expect(tx`select project_operational_hours(${P})`).rejects.toMatchObject({
        code: "42501",
      });
    },
    { inactive: true },
  ));
it("project detail SQL developer sees only own hours without profitability", () =>
  subject(
    async (tx) => {
      await tx`set local role postgres`;
      await tx`insert into permissions(key,module,resource,action,scope) values('techprojects.time_entries.view.own','techprojects','time_entries','view','own')`;
      await tx`insert into job_role_permission_overrides(workspace_id,role_id,permission_key,effect) values(${W},${R},'techprojects.time_entries.view.own','grant')`;
      await tx`insert into project_time_entries(workspace_id,project_id,user_id,hours,entry_date) values(${W},${P},${U},2,'2026-12-01'),(${W},${P},${O},99,'2026-12-01')`;
      await tx`set local role authenticated`;
      expect((await tx`select project_operational_hours(${P}) j`)[0].j).toMatchObject({
        hours: 2,
        entries: 1,
        scope: "own",
      });
    },
    { missing: HOURS },
  ));
it("project detail SQL manager sees led members only with team scope", () =>
  subject(
    async (tx) => {
      await tx`set local role postgres`;
      await tx`insert into permissions(key,module,resource,action,scope) values('techprojects.time_entries.view.team','techprojects','time_entries','view','team')`;
      await tx`insert into job_role_permission_overrides(workspace_id,role_id,permission_key,effect) values(${W},${R},'techprojects.time_entries.view.team','grant')`;
      await tx`insert into project_members values(${P},${U},${W},'manager')`;
      await tx`insert into project_time_entries(workspace_id,project_id,user_id,hours,entry_date) values(${W},${P},${U},2,'2026-12-01'),(${W},${P},${O},3,'2026-12-01')`;
      await tx`set local role authenticated`;
      expect((await tx`select project_operational_hours(${P}) j`)[0].j).toMatchObject({
        hours: 5,
        entries: 2,
        scope: "team",
      });
    },
    { missing: HOURS },
  ));
it("project finance wrapper permits temporary calculation without permanent writes", () =>
  subject(async (tx) => {
    const before = (await tx`select count(*) total from projects`)[0].total;
    const result =
      await tx`select project_finance_profitability(${P},'2026-10-01','2026-12-31','BRL') result`;
    expect(result[0].result).toEqual({ calculated: true });
    expect(
      (
        await tx`select relpersistence from pg_class where oid=to_regclass('pg_temp.project_profitability_scratch')`
      )[0].relpersistence,
    ).toBe("t");
    expect(
      (
        await tx`select prosecdef,provolatile from pg_proc where oid='project_finance_profitability(uuid,date,date,text)'::regprocedure`
      )[0],
    ).toEqual({ prosecdef: false, provolatile: "v" });
    expect((await tx`select count(*) total from projects`)[0].total).toBe(before);
  }));
it("project finance wrapper denies temporary calculation without Finance", () =>
  subject(
    async (tx) => {
      await expect(
        tx`select project_finance_profitability(${P},'2026-10-01','2026-12-31','BRL')`,
      ).rejects.toMatchObject({ code: "42501" });
    },
    { missing: FINANCE },
  ));
it("project finance wrapper denies temporary calculation with explicit deny", () =>
  subject(
    async (tx) => {
      await expect(
        tx`select project_finance_profitability(${P},'2026-10-01','2026-12-31','BRL')`,
      ).rejects.toMatchObject({ code: "42501" });
    },
    { deny: FINANCE },
  ));
it("project finance wrapper denies temporary calculation in a foreign workspace", () =>
  subject(
    async (tx) => {
      await expect(
        tx`select project_finance_profitability(${P},'2026-10-01','2026-12-31','BRL')`,
      ).rejects.toMatchObject({ code: "42501" });
    },
    { foreign: true },
  ));
it("project finance wrapper denies temporary calculation for an inactive member", () =>
  subject(
    async (tx) => {
      await expect(
        tx`select project_finance_profitability(${P},'2026-10-01','2026-12-31','BRL')`,
      ).rejects.toMatchObject({ code: "42501" });
    },
    { inactive: true },
  ));
it("legacy profitability scratch work is rejected by a read-only transaction", async () => {
  await expect(
    db.begin(async (tx) => {
      await tx`set transaction read only`;
      await tx`select project_profitability(${W},${P},null,'2026-10-01','2026-12-31','BRL')`;
    }),
  ).rejects.toMatchObject({ code: "25006" });
});
it("project finance SQL allows licensed effective finance access", () =>
  subject(async (tx) => {
    expect((await tx`select project_finance_authorize(${W})`).length).toBe(1);
  }));
it("project finance SQL denies profitability-only profiles", () =>
  subject(
    async (tx) => {
      await expect(tx`select project_finance_authorize(${W})`).rejects.toMatchObject({
        code: "42501",
      });
    },
    { missing: FINANCE },
  ));
it("project finance SQL denies explicit finance denial", () =>
  subject(
    async (tx) => {
      await expect(tx`select project_finance_authorize(${W})`).rejects.toMatchObject({
        code: "42501",
      });
    },
    { deny: FINANCE },
  ));
it("project finance SQL denies a foreign workspace parameter", () =>
  subject(async (tx) => {
    await expect(tx`select project_finance_authorize(${B})`).rejects.toMatchObject({
      code: "42501",
    });
  }));
it("project finance SQL denies inactive administrator before the bypass", () =>
  subject(
    async (tx) => {
      await expect(tx`select project_finance_authorize(${W})`).rejects.toMatchObject({
        code: "42501",
      });
    },
    { inactive: true },
  ));
it("project finance SQL denies an unlicensed finance module", () =>
  subject(async (tx) => {
    await tx`set local role postgres`;
    await tx`insert into workspace_modules values(${W},'projects',true),(${W},'finance',false)`;
    await tx`set local role authenticated`;
    await expect(tx`select project_finance_authorize(${W})`).rejects.toMatchObject({
      code: "42501",
    });
  }));
it("project parties SQL records an explicit compatible selection without changing documents", () =>
  subject(async (tx) => {
    await tx`set local role postgres`;
    await tx`insert into companies(id,workspace_id) values(${COMPANY},${W})`;
    await tx`set local role authenticated`;
    expect(
      (
        await tx`select project_update_parties(${P},${COMPANY},null,${COMPANY},null,'Conferência explícita') id`
      )[0].id,
    ).toBe(P);
  }));
it("project parties SQL rejects a foreign company", () =>
  subject(async (tx) => {
    await tx`set local role postgres`;
    await tx`insert into companies(id,workspace_id) values(${OTHER},${B})`;
    await tx`set local role authenticated`;
    await expect(
      tx`select project_update_parties(${P},${OTHER},null,${COMPANY},null,'Conferência explícita')`,
    ).rejects.toMatchObject({ code: "42501" });
  }));
it("project parties SQL rejects a contact from another company", () =>
  subject(async (tx) => {
    await tx`set local role postgres`;
    await tx`insert into companies(id,workspace_id) values(${COMPANY},${W})`;
    await tx`insert into contacts(id,workspace_id,company_id) values(${OTHER},${W},${OTHER})`;
    await tx`set local role authenticated`;
    await expect(
      tx`select project_update_parties(${P},${COMPANY},${OTHER},${COMPANY},null,'Conferência explícita')`,
    ).rejects.toMatchObject({ code: "42501" });
  }));
it("project parties SQL rejects stale expected links", () =>
  subject(async (tx) => {
    await expect(
      tx`select project_update_parties(${P},null,null,null,null,'Conferência explícita')`,
    ).rejects.toMatchObject({ code: "40001" });
  }));

it("project parties SQL rejects missing project update permission", () =>
  subject(
    async (tx) => {
      await expect(
        tx`select project_update_parties(${P},null,null,${COMPANY},null,'Conferência explícita')`,
      ).rejects.toMatchObject({ code: "42501" });
    },
    { missing: "techprojects.projects.update.workspace" },
  ));
it("project parties SQL respects explicit project update deny", () =>
  subject(
    async (tx) => {
      await expect(
        tx`select project_update_parties(${P},null,null,${COMPANY},null,'Conferência explícita')`,
      ).rejects.toMatchObject({ code: "42501" });
    },
    { deny: "techprojects.projects.update.workspace" },
  ));
it("project parties SQL rejects another active workspace", () =>
  subject(
    async (tx) => {
      await expect(
        tx`select project_update_parties(${P},null,null,${COMPANY},null,'Conferência explícita')`,
      ).rejects.toMatchObject({ code: "42501" });
    },
    { foreign: true },
  ));
it("project parties SQL rejects an inactive member", () =>
  subject(
    async (tx) => {
      await expect(
        tx`select project_update_parties(${P},null,null,${COMPANY},null,'Conferência explícita')`,
      ).rejects.toMatchObject({ code: "42501" });
    },
    { inactive: true },
  ));
it("project parties SQL rejects read-only review sessions", () =>
  subject(
    async (tx) => {
      await expect(
        tx`select project_update_parties(${P},null,null,${COMPANY},null,'Conferência explícita')`,
      ).rejects.toMatchObject({ code: "42501" });
    },
    { readOnly: true },
  ));
it("project parties SQL checks hidden linked deals without exposing their data", () =>
  subject(async (tx) => {
    await tx`set local role postgres`;
    await tx`insert into companies(id,workspace_id) values(${COMPANY},${W})`;
    await tx`insert into deals(id,workspace_id,company_id) values(${OTHER},${W},${OTHER})`;
    await tx`insert into project_deal_links(project_id,deal_id) values(${P},${OTHER})`;
    await tx`set local role authenticated`;
    await expect(
      tx`select project_update_parties(${P},${COMPANY},null,${COMPANY},null,'Conferência explícita')`,
    ).rejects.toMatchObject({ code: "23514" });
  }));

it("project finance wrappers reject a project hidden by an additional restrictive policy", () =>
  subject(async (tx) => {
    await tx`set local role postgres`;
    await tx.unsafe(
      `CREATE POLICY fixture_private_project ON projects AS RESTRICTIVE FOR SELECT TO authenticated USING(id <> '${P}')`,
    );
    await tx`set local role authenticated`;
    await expect(
      tx`select project_finance_profitability(${P},'2026-12-01','2026-12-10','BRL')`,
    ).rejects.toMatchObject({ code: "42501" });
  }));
it("project finance wrapper denies missing finance access before any legacy calculation", () =>
  subject(
    async (tx) => {
      await expect(
        tx`select project_finance_profitability(${P},'2026-12-01','2026-12-10','BRL')`,
      ).rejects.toMatchObject({ code: "42501" });
    },
    { missing: FINANCE },
  ));
it("project finance wrappers keep anonymous execution revoked", async () => {
  const rows =
    await db`select proname,has_function_privilege('anon',oid,'execute') allowed from pg_proc where pronamespace='public'::regnamespace and proname in('project_finance_profitability','project_finance_measurements','project_finance_purchase_profitability')`;
  expect(rows).toHaveLength(3);
  expect(rows.every((r) => r.allowed === false)).toBe(true);
});

it("project hours SQL uses the official duration and keeps legacy hours separate without cost access", () =>
  subject(async (tx) => {
    await tx`set local role postgres`;
    await tx`insert into project_time_entries(workspace_id,project_id,user_id,hours,duration_seconds,entry_date,description) values(${W},${P},${U},9,3600,'2026-12-01','Conferir 100% literal')`;
    await tx`set local role authenticated`;
    const rows = (
      await tx`select project_hours_grid_read(${P},'2026-12-01','2026-12-10',null,'100%','draft','hours','asc',100,0,null,'page') j`
    )[0].j;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ hours: 1, legacy_hours: 9 });
    expect(rows[0]).not.toHaveProperty("hourly_rate");
    expect((await tx`select project_operational_hours(${P}) j`)[0].j.hours).toBe(1);
  }));
it("project hours SQL rejects arbitrary ordering without executing it", () =>
  subject(async (tx) => {
    await expect(
      tx`select project_hours_grid_read(${P},null,null,null,'',null,'hours;drop table projects','asc',100,0,null,'page')`,
    ).rejects.toMatchObject({ code: "22023" });
  }));
it("project hours SQL export cannot reuse view-only grants", () =>
  subject(async (tx) => {
    await expect(
      tx`select project_hours_grid_read(${P},null,null,null,'',null,'entry_date','desc',100,0,null,'export')`,
    ).rejects.toMatchObject({ code: "42501" });
  }));

it("project parties SQL journals explicit company decisions in both canonical histories without granting journal writes", () =>
  subject(async (tx) => {
    await tx`set local role postgres`;
    await tx`insert into companies(id,workspace_id) values(${OTHER},${W})`;
    await tx`set local role authenticated`;
    await tx`select project_update_parties(${P},${OTHER},null,${COMPANY},null,'Escolha explícita conferida')`;
    expect(
      (
        await tx`select has_table_privilege('authenticated','project_link_changes','insert') allowed`
      )[0].allowed,
    ).toBe(false);
    await tx`set local role postgres`;
    const changes = await tx`select old_value,new_value,evidence,actor from project_link_changes`;
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({ old_value: COMPANY, new_value: OTHER, actor: U });
    const reviewed =
      await tx`select before_values,after_values,after_xmin from project_link_review_rows`;
    expect(reviewed).toHaveLength(1);
    expect(reviewed[0].after_values).toEqual({ company_id: OTHER });
    expect(reviewed[0].after_xmin).toBe(
      (await tx`select xmin::text v from projects where id=${P}`)[0].v,
    );
  }));

it("project parties SQL keeps free-text reasons out of the project-view event surface", () =>
  subject(async (tx) => {
    await tx`set local role postgres`;
    await tx`insert into companies(id,workspace_id) values(${OTHER},${W})`;
    await tx`set local role authenticated`;
    await tx`select project_update_parties(${P},${OTHER},null,${COMPANY},null,'Nota interna de revisão')`;
    const events = await tx`select before_links,after_links from project_reference_events`;
    expect(JSON.stringify(events)).not.toContain("Nota interna");
    expect(
      (
        await tx`select has_table_privilege('authenticated','project_reference_notes','select') allowed`
      )[0].allowed,
    ).toBe(false);
    await tx`set local role postgres`;
    expect((await tx`select reason from project_reference_notes`)[0].reason).toBe(
      "Nota interna de revisão",
    );
  }));

it("project hours SQL intersects export own with the broader visible workspace rows", () =>
  subject(async (tx) => {
    await tx`set local role postgres`;
    await tx`insert into permissions(key,module,resource,action,scope) values('techprojects.time_entries.export.own','techprojects','time_entries','export','own')`;
    await tx`insert into job_role_permission_overrides(workspace_id,role_id,permission_key,effect) values(${W},${R},'techprojects.time_entries.export.own','grant')`;
    await tx`insert into project_time_entries(workspace_id,project_id,user_id,hours,entry_date) values(${W},${P},${U},1,'2026-12-01'),(${W},${P},${O},2,'2026-12-01')`;
    await tx`set local role authenticated`;
    const visible = (
      await tx`select project_hours_grid_read(${P},null,null,null,'',null,'entry_date','desc',100,0,null,'page') j`
    )[0].j;
    expect(visible).toHaveLength(2);
    const exported = (
      await tx`select project_hours_grid_read(${P},null,null,null,'',null,'entry_date','desc',100,0,null,'export') j`
    )[0].j;
    expect(exported).toHaveLength(1);
    expect(exported[0].user_id).toBe(U);
  }));

const MA = "72000000-0000-4000-8000-000000000001",
  MB = "72000000-0000-4000-8000-000000000002";
async function mergeFixtureRows(tx: postgres.TransactionSql) {
  await tx`set local role postgres`;
  await tx`insert into companies(id,workspace_id,name) values(${MA},${W},'Principal fictícia'),(${MB},${W},'Secundária fictícia')`;
  await tx`set local role authenticated`;
}
it("joint SQL security preserves the allowed merge and undo through invoker wrappers", () =>
  subject(async (tx) => {
    await mergeFixtureRows(tx);
    expect((await tx`select record_merge_preview('companies',${MA},${MB}) j`)[0].j).toEqual([]);
    const id = (await tx`select record_merge_apply('companies',${MA},${MB},ARRAY['name']) id`)[0]
      .id;
    await tx`set local role postgres`;
    expect((await tx`select name from companies where id=${MA}`)[0].name).toBe(
      "Secundária fictícia",
    );
    await tx`set local role authenticated`;
    await tx`select record_merge_undo(${id})`;
    await tx`set local role postgres`;
    expect((await tx`select name,deleted_at from companies where id=${MA}`)[0].name).toBe(
      "Principal fictícia",
    );
    expect((await tx`select deleted_at from companies where id=${MB}`)[0].deleted_at).toBeNull();
  }));
it("joint release copies a unique CNPJ after archiving and restores both companies on undo", () =>
  subject(async (tx) => {
    await mergeFixtureRows(tx);
    await tx`set local role postgres`;
    await tx`update companies set cnpj='11111111000111' where id=${MB}`;
    await tx`set local role authenticated`;
    const id = (await tx`select record_merge_apply('companies',${MA},${MB},ARRAY['cnpj']) id`)[0]
      .id;
    await tx`set local role postgres`;
    expect((await tx`select cnpj from companies where id=${MA}`)[0].cnpj).toBe("11111111000111");
    expect(
      (await tx`select deleted_at is not null archived from companies where id=${MB}`)[0].archived,
    ).toBe(true);
    await tx`set local role authenticated`;
    await tx`select record_merge_undo(${id})`;
    await tx`set local role postgres`;
    expect((await tx`select cnpj from companies where id=${MA}`)[0].cnpj).toBeNull();
    expect((await tx`select cnpj,deleted_at from companies where id=${MB}`)[0]).toMatchObject({
      cnpj: "11111111000111",
      deleted_at: null,
    });
  }));
it("joint release bulk moves linked rows and undo preserves their content and unrelated links", () =>
  subject(async (tx) => {
    await mergeFixtureRows(tx);
    await tx`set local role postgres`;
    await tx`insert into project_merge_fixture_refs(company_id,note)
      select ${MB}::uuid,'original-'||n from generate_series(1,2000) n`;
    await tx`insert into project_merge_fixture_refs(company_id,note) values(${MA},'existing-primary')`;
    await tx`set local role authenticated`;
    expect((await tx`select record_merge_stage_chunk('companies',${MA},${MB},200) n`)[0].n).toBe(
      200,
    );
    expect((await tx`select record_merge_stage_chunk('companies',${MA},${MB},1000) n`)[0].n).toBe(
      1000,
    );
    const id = (await tx`select record_merge_apply('companies',${MA},${MB},ARRAY[]::text[]) id`)[0]
      .id;
    await tx`set local role postgres`;
    expect(
      Number(
        (await tx`select count(*) n from project_merge_fixture_refs where company_id=${MA}`)[0].n,
      ),
    ).toBe(2001);
    const log = (await tx`select moved_refs from record_merges where id=${id}`)[0].moved_refs;
    expect(log).toHaveLength(3);
    expect(log.every((entry: { op: string }) => entry.op === "bulk_update")).toBe(true);
    expect(log.reduce((n: number, entry: { keys: unknown[] }) => n + entry.keys.length, 0)).toBe(
      2000,
    );
    expect(Number((await tx`select count(*) n from merge_private.record_merge_staging`)[0].n)).toBe(
      0,
    );
    await tx`set local role authenticated`;
    await tx`select record_merge_undo(${id})`;
    await tx`set local role postgres`;
    expect(
      Number(
        (
          await tx`select count(*) n from project_merge_fixture_refs where company_id=${MB} and note like 'original-%'`
        )[0].n,
      ),
    ).toBe(2000);
    expect(await tx`select note from project_merge_fixture_refs where company_id=${MA}`).toEqual([
      { note: "existing-primary" },
    ]);
  }));
it("joint release can cancel staged rows without merging the companies", () =>
  subject(async (tx) => {
    await mergeFixtureRows(tx);
    await tx`set local role postgres`;
    await tx`insert into project_merge_fixture_refs(company_id,note) select ${MB}::uuid,'cancel-'||n from generate_series(1,50) n`;
    await tx`set local role authenticated`;
    expect((await tx`select record_merge_stage_chunk('companies',${MA},${MB},25) n`)[0].n).toBe(25);
    expect((await tx`select record_merge_stage_revert('companies',${MA},${MB}) n`)[0].n).toBe(25);
    await tx`set local role postgres`;
    expect(
      Number(
        (await tx`select count(*) n from project_merge_fixture_refs where company_id=${MB}`)[0].n,
      ),
    ).toBe(50);
    expect((await tx`select deleted_at from companies where id=${MB}`)[0].deleted_at).toBeNull();
    expect(Number((await tx`select count(*) n from merge_private.record_merge_staging`)[0].n)).toBe(
      0,
    );
  }));
it("joint staged merge denies missing permission", () =>
  subject(
    async (tx) => {
      await mergeFixtureRows(tx);
      await expect(
        tx`select record_merge_stage_chunk('companies',${MA},${MB},25)`,
      ).rejects.toMatchObject({ code: "42501" });
    },
    { missing: "techsales.companies.merge.workspace" },
  ));
it("joint staged merge denies explicit deny", () =>
  subject(
    async (tx) => {
      await mergeFixtureRows(tx);
      await expect(
        tx`select record_merge_stage_chunk('companies',${MA},${MB},25)`,
      ).rejects.toMatchObject({ code: "42501" });
    },
    { deny: "techsales.companies.merge.workspace" },
  ));
it("joint staged merge denies foreign active workspace", () =>
  subject(
    async (tx) => {
      await mergeFixtureRows(tx);
      await expect(
        tx`select record_merge_stage_chunk('companies',${MA},${MB},25)`,
      ).rejects.toMatchObject({ code: "42501" });
    },
    { foreign: true },
  ));
it("joint staged merge denies inactive membership", () =>
  subject(
    async (tx) => {
      await mergeFixtureRows(tx);
      await expect(
        tx`select record_merge_stage_chunk('companies',${MA},${MB},25)`,
      ).rejects.toMatchObject({ code: "42501" });
    },
    { inactive: true },
  ));
it("joint staged merge denies read-only review", () =>
  subject(
    async (tx) => {
      await mergeFixtureRows(tx);
      await expect(
        tx`select record_merge_stage_chunk('companies',${MA},${MB},25)`,
      ).rejects.toMatchObject({ code: "42501" });
    },
    { readOnly: true },
  ));
it("joint SQL security denies missing merge permission", () =>
  subject(
    async (tx) => {
      await mergeFixtureRows(tx);
      await expect(
        tx`select record_merge_apply('companies',${MA},${MB},ARRAY[]::text[])`,
      ).rejects.toMatchObject({ code: "42501" });
    },
    { missing: "techsales.companies.merge.workspace" },
  ));
it("joint SQL security makes explicit merge deny prevail", () =>
  subject(
    async (tx) => {
      await mergeFixtureRows(tx);
      await expect(
        tx`select record_merge_apply('companies',${MA},${MB},ARRAY[]::text[])`,
      ).rejects.toMatchObject({ code: "42501" });
    },
    { deny: "techsales.companies.merge.workspace" },
  ));
it("joint SQL security denies a foreign active workspace", () =>
  subject(
    async (tx) => {
      await mergeFixtureRows(tx);
      await expect(
        tx`select record_merge_apply('companies',${MA},${MB},ARRAY[]::text[])`,
      ).rejects.toMatchObject({ code: "42501" });
    },
    { foreign: true },
  ));
it("joint SQL security denies an inactive member", () =>
  subject(
    async (tx) => {
      await mergeFixtureRows(tx);
      await expect(
        tx`select record_merge_apply('companies',${MA},${MB},ARRAY[]::text[])`,
      ).rejects.toMatchObject({ code: "42501" });
    },
    { inactive: true },
  ));
it("joint SQL security denies a read-only review", () =>
  subject(
    async (tx) => {
      await mergeFixtureRows(tx);
      await expect(
        tx`select record_merge_apply('companies',${MA},${MB},ARRAY[]::text[])`,
      ).rejects.toMatchObject({ code: "42501" });
    },
    { readOnly: true },
  ));
it("joint SQL security prevents caller mutation of the undo journal and anonymous execution", async () => {
  const privileges =
    await db`select has_table_privilege('authenticated','record_merges','update') u,has_table_privilege('authenticated','record_merges','insert') i,has_table_privilege('authenticated','record_merges','delete') d,has_function_privilege('anon','public.record_merge_apply(text,uuid,uuid,text[])','execute') e`;
  expect(privileges[0]).toEqual({ u: false, i: false, d: false, e: false });
  const wrappers =
    await db`select proname,prosecdef from pg_proc where oid in('public.record_merge_apply(text,uuid,uuid,text[])'::regprocedure,'public.record_merge_undo(uuid)'::regprocedure,'public.record_merge_preview(text,uuid,uuid)'::regprocedure)`;
  expect(wrappers).toHaveLength(3);
  expect(wrappers.every((r) => r.prosecdef === false)).toBe(true);
});

it(
  "project hours SQL reads 57776 entries with a large real permission context within the unchanged eight second budget",
  () =>
    subject(async (tx) => {
      await tx`set local role postgres`;
      await tx.unsafe(`INSERT INTO permissions(key,module,resource,action,scope)
      SELECT 'techsales.volume_'||n||'.view.workspace','techsales','volume_'||n,'view','workspace' FROM generate_series(1,5000) n;
      INSERT INTO job_role_permission_overrides(workspace_id,role_id,permission_key,effect)
      SELECT '${W}','${R}',key,'grant' FROM permissions WHERE key LIKE 'techsales.volume_%';`);
      await tx`insert into project_time_entries(workspace_id,project_id,user_id,hours,entry_date)
      select ${W},${P},case when n%2=0 then ${U}::uuid else ${O}::uuid end,1,'2026-12-01'::date
      from generate_series(1,57776) n`;
      await tx`set local statement_timeout='8s'`;
      await tx`set local role authenticated`;
      expect((await tx`select project_operational_hours(${P}) j`)[0].j).toMatchObject({
        hours: 57776,
        entries: 57776,
        scope: "workspace",
      });
      const first = (
        await tx`select project_hours_grid_read(${P},null,null,null,'',null,'entry_date','desc',101,0,null,'page') j`
      )[0].j;
      const next = (
        await tx`select project_hours_grid_read(${P},null,null,null,'',null,'entry_date','desc',101,101,null,'page') j`
      )[0].j;
      expect(first).toHaveLength(101);
      expect(next).toHaveLength(101);
      expect(new Set([...first, ...next].map((row: { id: string }) => row.id)).size).toBe(202);
      expect(JSON.stringify(first)).not.toMatch(/cost_rate|bill_rate|planned_cost|total_value/);
      await tx`set local role postgres`;
      await tx`delete from job_role_permission_overrides where role_id=${R} and permission_key=${HOURS}`;
      for (const scope of ["own", "team"]) {
        const key = "techprojects.time_entries.view." + scope;
        await tx`insert into permissions(key,module,resource,action,scope) values(${key},'techprojects','time_entries','view',${scope}) ON CONFLICT DO NOTHING`;
        await tx`insert into job_role_permission_overrides(workspace_id,role_id,permission_key,effect) values(${W},${R},${key},'grant')`;
        if (scope === "team")
          await tx`insert into project_members values(${P},${U},${W},'manager')`;
        await tx`set local role authenticated`;
        expect((await tx`select project_operational_hours(${P}) j`)[0].j).toMatchObject({
          hours: scope === "own" ? 28888 : 57776,
          entries: scope === "own" ? 28888 : 57776,
          scope,
        });
        await tx`set local role postgres`;
      }
    }),
  30000,
);

it.each(["own", "team", "own_team", "workspace"])(
  "project hours optimized RLS preserves the original visible row set for %s",
  (scope) =>
    subject(
      async (tx) => {
        await tx`set local role postgres`;
        for (const kind of ["own", "team"]) {
          const key = "techprojects.time_entries.view." + kind;
          await tx`insert into permissions(key,module,resource,action,scope) values(${key},'techprojects','time_entries','view',${kind}) ON CONFLICT DO NOTHING`;
          if (scope === kind || scope === "own_team")
            await tx`insert into job_role_permission_overrides(workspace_id,role_id,permission_key,effect) values(${W},${R},${key},'grant')`;
        }
        await tx`insert into project_members values(${P},${U},${W},'manager')`;
        await tx`insert into project_time_entries(workspace_id,project_id,user_id,hours,entry_date) values
      (${W},${P},${U},2,'2026-12-01'),(${W},${P},${O},99,'2026-12-01'),(${W},${P2},${O},7,'2026-12-01'),(${B},${P},${U},1000,'2026-12-01')`;
        await tx`set local role authenticated`;
        const optimized = await tx`select id from project_time_entries order by id`;
        await tx`set local role postgres`;
        await tx.unsafe(
          "ALTER POLICY work_time_view ON project_time_entries USING(work_time_context_access((SELECT work_time_context()),workspace_id,project_id,user_id,'view'))",
        );
        await tx`set local role authenticated`;
        const original = await tx`select id from project_time_entries order by id`;
        expect(optimized).toEqual(original);
        expect(optimized).toHaveLength(scope === "workspace" ? 3 : scope === "own" ? 1 : 2);
      },
      scope === "workspace" ? {} : { missing: HOURS },
    ),
);

it.each([
  { name: "missing permission", options: { missing: HOURS } },
  { name: "explicit deny", options: { deny: HOURS } },
  { name: "foreign active workspace", options: { foreign: true } },
  { name: "inactive membership", options: { inactive: true } },
])("project hours optimized direct table RLS denies $name", ({ options }) =>
  subject(async (tx) => {
    await tx`set local role postgres`;
    await tx`insert into project_time_entries(workspace_id,project_id,user_id,hours,entry_date) values(${W},${P},${U},42,'2026-12-01')`;
    await tx`set local role authenticated`;
    expect(await tx`select id from project_time_entries`).toHaveLength(0);
  }, options),
);
