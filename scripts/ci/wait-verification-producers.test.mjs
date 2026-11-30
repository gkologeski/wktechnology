import { test } from "node:test";
import assert from "node:assert/strict";
import {
  PRODUCER_NAMES,
  parseProducerConfig,
  inspectProducerJobs,
  waitForVerificationProducers,
  runCli,
} from "./wait-verification-producers.mjs";

const env = {
  GITHUB_REPOSITORY: "example/erp",
  GITHUB_RUN_ID: "100123",
  GITHUB_RUN_ATTEMPT: "2",
  GITHUB_TOKEN: "sensitive-test-token-never-log",
  GITHUB_OUTPUT: "/tmp/producer-output-fixture",
};
const config = parseProducerConfig(env);
const jobs = () =>
  PRODUCER_NAMES.map((name, index) => ({
    name,
    id: index + 1,
    run_id: config.runId,
    run_attempt: config.attempt,
    run_url: config.runUrl,
    head_sha: "a".repeat(40),
    status: "completed",
    conclusion: "success",
  }));
const inventory = (rows = jobs()) => ({ total_count: rows.length, jobs: rows });
const response = (payload, options) => new Response(JSON.stringify(payload), options);
function clock() {
  let time = 0;
  return {
    now: () => time,
    sleep: async (ms) => {
      time += ms;
    },
    advance: (ms) => {
      time += ms;
    },
  };
}

test("binds GET to the current attempt on the fixed GitHub API host", async () => {
  let calls = 0;
  const result = await waitForVerificationProducers(config, {
    fetcher: async (url, options) => {
      calls++;
      assert.equal(
        url,
        "https://api.github.com/repos/example/erp/actions/runs/100123/attempts/2/jobs?per_page=100",
      );
      assert.equal(options.method, "GET");
      assert.equal(options.redirect, "error");
      assert.equal(options.cache, "no-store");
      assert.equal(options.headers.Authorization, `Bearer ${env.GITHUB_TOKEN}`);
      assert.equal(options.headers["User-Agent"], "TechERP-CI-verification");
      assert.ok(options.signal instanceof AbortSignal);
      return response(inventory());
    },
  });
  assert.deepEqual(result, { shards: "success", types: "success" });
  assert.equal(calls, 1);
});

test("waits for missing, queued and running jobs without declaring success", async () => {
  const c = clock(),
    progress = [];
  const pending = jobs();
  pending[3] = { ...pending[3], status: "queued", conclusion: null };
  pending[4] = { ...pending[4], status: "in_progress", conclusion: null };
  const sequence = [inventory([]), inventory(pending), inventory()];
  let calls = 0;
  assert.deepEqual(
    await waitForVerificationProducers(config, {
      ...c,
      pollMs: 5,
      maxWaitMs: 100,
      onProgress: (n) => progress.push(n),
      fetcher: async () => response(sequence[calls++]),
    }),
    { shards: "success", types: "success" },
  );
  assert.equal(calls, 3);
  assert.equal(c.now(), 10);
  assert.deepEqual(progress, [0, 3]);
});

for (const conclusion of [
  "failure",
  "cancelled",
  "skipped",
  "neutral",
  "timed_out",
  "action_required",
  "stale",
  "startup_failure",
])
  test(`fails promptly when a required producer is ${conclusion}`, async () => {
    const rows = jobs();
    rows[0].conclusion = conclusion;
    await assert.rejects(
      waitForVerificationProducers(config, {
        fetcher: async () => response(inventory(rows)),
        sleep: async () => assert.fail("Must not wait after failure"),
      }),
      { code: "producer" },
    );
  });

for (const [name, mutate] of [
  [
    "foreign run",
    (j) => {
      j[0].run_id++;
    },
  ],
  [
    "foreign repository",
    (j) => {
      j[0].run_url = "https://api.github.com/repos/other/erp/actions/runs/100123";
    },
  ],
  [
    "stale explicit attempt",
    (j) => {
      j[0].run_attempt = 1;
    },
  ],
  [
    "absent attempt",
    (j) => {
      delete j[0].run_attempt;
    },
  ],
  [
    "duplicate names",
    (j) => {
      j[1].name = j[0].name;
    },
  ],
  [
    "duplicate ids",
    (j) => {
      j[1].id = j[0].id;
    },
  ],
  [
    "malformed id",
    (j) => {
      j[0].id = "1";
    },
  ],
  [
    "malformed SHA",
    (j) => {
      j[0].head_sha = "short";
    },
  ],
  [
    "inconsistent producer SHAs",
    (j) => {
      j[1].head_sha = "b".repeat(40);
    },
  ],
])
  test(`rejects ${name} before trusting successful conclusions`, () => {
    const rows = jobs();
    mutate(rows);
    assert.throws(() => inspectProducerJobs(inventory(rows), config), { code: "identity" });
  });

test("attempt binding uses its endpoint; a PR producer SHA need not be the synthetic checkout SHA", () => {
  const rows = jobs();
  rows.forEach((j) => {
    j.run_attempt = 2;
  });
  assert.equal(inspectProducerJobs(inventory(rows), config).ready, true);
  // Neither GITHUB_SHA nor arbitrary repository/attempt environment changes the selected API path.
  assert.equal(parseProducerConfig({ ...env, GITHUB_SHA: "b".repeat(40) }).url, config.url);
});

test("ignores unrelated jobs and never counts them toward the five producers", () => {
  const rows = jobs();
  rows.pop();
  rows.push({
    name: "Full verification and performance",
    status: "completed",
    conclusion: "success",
  });
  assert.deepEqual(inspectProducerJobs(inventory(rows), config), { ready: false, completed: 4 });
});

for (const [name, mutate] of [
  [
    "unknown status",
    (j) => {
      j[0].status = "invented";
    },
  ],
  [
    "unfinished success",
    (j) => {
      j[0].status = "in_progress";
    },
  ],
  [
    "missing conclusion",
    (j) => {
      j[0].conclusion = null;
    },
  ],
])
  test(`rejects ${name}`, () => {
    const rows = jobs();
    mutate(rows);
    assert.throws(() => inspectProducerJobs(inventory(rows), config), { code: "status" });
  });

test("rejects malformed and truncated inventories", async () => {
  for (const payload of [
    null,
    [],
    {},
    { jobs: [] },
    { total_count: 7, jobs: jobs() },
    { total_count: 101, jobs: jobs() },
    inventory([null]),
  ])
    assert.throws(() => inspectProducerJobs(payload, config), { code: "schema" });
  await assert.rejects(
    waitForVerificationProducers(config, {
      fetcher: async () =>
        response(inventory(), { headers: { link: '<https://api.github.com/next>; rel="next"' } }),
    }),
    { code: "api" },
  );
});

test("missing producers expire at a bounded deadline without success", async () => {
  const c = clock();
  let calls = 0;
  await assert.rejects(
    waitForVerificationProducers(config, {
      ...c,
      maxWaitMs: 12,
      pollMs: 5,
      fetcher: async () => {
        calls++;
        return response(inventory([]));
      },
    }),
    { code: "timeout" },
  );
  assert.equal(calls, 3);
  assert.equal(c.now(), 12);
});

test("a response arriving after the deadline cannot pass", async () => {
  const c = clock();
  await assert.rejects(
    waitForVerificationProducers(config, {
      ...c,
      maxWaitMs: 10,
      fetcher: async () => {
        c.advance(11);
        return response(inventory());
      },
    }),
    { code: "timeout" },
  );
});

test("an unresponsive HTTP operation is aborted within the remaining bounded wait", async () => {
  const keepAlive = setTimeout(() => {}, 1000);
  try {
    await assert.rejects(
      waitForVerificationProducers(config, {
        maxWaitMs: 10,
        fetcher: async (_, { signal }) =>
          new Promise((_, reject) => {
            signal.addEventListener("abort", () => reject(signal.reason), { once: true });
          }),
      }),
      { code: "api" },
    );
  } finally {
    clearTimeout(keepAlive);
  }
});

test("rejects failed API, invalid JSON and oversized body without reflecting their contents", async () => {
  for (const fetcher of [
    async () => {
      throw Error(env.GITHUB_TOKEN);
    },
    async () => new Response(env.GITHUB_TOKEN, { status: 403 }),
    async () => new Response(env.GITHUB_TOKEN),
    async () => new Response("x".repeat(1024 * 1024 + 1)),
  ]) {
    await assert.rejects(waitForVerificationProducers(config, { fetcher }), (error) => {
      assert.equal(error.message.includes(env.GITHUB_TOKEN), false);
      return true;
    });
  }
});

test("rejects invalid environment and polling bounds without transmitting a token", async () => {
  for (const patch of [
    { GITHUB_REPOSITORY: "example/../elsewhere" },
    { GITHUB_REPOSITORY: "example/.." },
    { GITHUB_RUN_ID: "100123?redirect=evil" },
    { GITHUB_RUN_ID: "0" },
    { GITHUB_RUN_ATTEMPT: "0" },
    { GITHUB_RUN_ATTEMPT: "2.1" },
    { GITHUB_TOKEN: "" },
    { GITHUB_TOKEN: "token\r\nheader" },
  ])
    assert.throws(() => parseProducerConfig({ ...env, ...patch }), { code: "configuration" });
  for (const bounds of [{ maxWaitMs: 900001 }, { maxWaitMs: 0 }, { pollMs: 0 }, { pollMs: 30001 }])
    await assert.rejects(
      waitForVerificationProducers(config, {
        ...bounds,
        fetcher: async () => assert.fail("Must not fetch"),
      }),
      { code: "configuration" },
    );
  await assert.rejects(
    waitForVerificationProducers(
      { ...config, url: "https://other.invalid/jobs" },
      {
        fetcher: async () => assert.fail("Must not send the token to another destination"),
      },
    ),
    { code: "configuration" },
  );
});

test("an invalid or backwards clock cannot make the wait unbounded", async () => {
  await assert.rejects(
    waitForVerificationProducers(config, {
      now: () => Number.NaN,
      fetcher: async () => assert.fail("Must not fetch"),
    }),
    { code: "clock" },
  );
  const times = [10, 9];
  await assert.rejects(
    waitForVerificationProducers(config, {
      now: () => times.shift(),
      fetcher: async () => assert.fail("Must not fetch"),
    }),
    { code: "clock" },
  );
  const afterRequest = [0, 0, Number.NaN];
  await assert.rejects(
    waitForVerificationProducers(config, {
      now: () => afterRequest.shift(),
      fetcher: async () => response(inventory()),
    }),
    { code: "clock" },
  );
});

test("CLI writes success outputs only after all five producers succeed", async () => {
  const writes = [],
    logs = [];
  const code = await runCli(env, {
    fetcher: async () => response(inventory()),
    write: (path, body) => writes.push({ path, body }),
    log: (s) => logs.push(s),
    errorLog: assert.fail,
  });
  assert.equal(code, 0);
  assert.deepEqual(writes, [{ path: env.GITHUB_OUTPUT, body: "shards=success\ntypes=success\n" }]);
  assert.equal(JSON.stringify(logs).includes(env.GITHUB_TOKEN), false);
});

test("CLI writes failure outputs and a nonzero exit on failed or unavailable producers", async () => {
  for (const fetcher of [
    async () => {
      const rows = jobs();
      rows[4].conclusion = "cancelled";
      return response(inventory(rows));
    },
    async () => {
      throw Error(env.GITHUB_TOKEN);
    },
  ]) {
    const writes = [],
      logs = [];
    assert.equal(
      await runCli(env, {
        fetcher,
        write: (_, body) => writes.push(body),
        log: (s) => logs.push(s),
        errorLog: (s) => logs.push(s),
      }),
      1,
    );
    assert.deepEqual(writes, ["shards=failure\ntypes=failure\n"]);
    assert.equal(JSON.stringify(logs).includes(env.GITHUB_TOKEN), false);
  }
});

test("an invalid output path or failed output write cannot produce a successful CLI exit", async () => {
  for (const broken of [
    { ...env, GITHUB_OUTPUT: "" },
    { ...env, GITHUB_OUTPUT: "/tmp/x\nkey=success" },
  ])
    assert.equal(
      await runCli(broken, { fetcher: assert.fail, write: assert.fail, errorLog: () => {} }),
      1,
    );
  assert.equal(
    await runCli(env, {
      fetcher: async () => response(inventory()),
      write: () => {
        throw Error(env.GITHUB_TOKEN);
      },
      errorLog: (message) => assert.equal(message.includes(env.GITHUB_TOKEN), false),
    }),
    1,
  );
});
