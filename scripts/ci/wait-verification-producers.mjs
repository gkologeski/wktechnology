#!/usr/bin/env node
// Prepare the aggregate runner early, but never aggregate unfinished producers.
// The separate artifact validator still enforces the original SHA/source/timing budget.
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const PRODUCER_NAMES = Object.freeze([
  "Verification shard 1/4",
  "Verification shard 2/4",
  "Verification shard 3/4",
  "Verification shard 4/4",
  "Full native type verification",
]);
const MAX_WAIT_MS = 15 * 60 * 1000;
const MAX_BODY_BYTES = 1024 * 1024;
class ProducerGateError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "ProducerGateError";
    this.code = code;
  }
}
const reject = (code, message) => {
  throw new ProducerGateError(code, message);
};
const positiveInteger = (value) => Number.isSafeInteger(value) && value > 0;

export function parseProducerConfig(env) {
  const repository = env.GITHUB_REPOSITORY;
  if (
    typeof repository !== "string" ||
    !/^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9_.-]{1,100}$/.test(repository) ||
    [".", ".."].includes(repository.split("/")[1]) ||
    !/^[1-9][0-9]*$/.test(env.GITHUB_RUN_ID ?? "") ||
    !/^[1-9][0-9]*$/.test(env.GITHUB_RUN_ATTEMPT ?? "") ||
    !positiveInteger(Number(env.GITHUB_RUN_ID)) ||
    !positiveInteger(Number(env.GITHUB_RUN_ATTEMPT)) ||
    typeof env.GITHUB_TOKEN !== "string" ||
    !env.GITHUB_TOKEN.trim() ||
    /[\r\n]/.test(env.GITHUB_TOKEN)
  )
    reject("configuration", "Invalid producer verification configuration.");
  const runId = Number(env.GITHUB_RUN_ID);
  const attempt = Number(env.GITHUB_RUN_ATTEMPT);
  return {
    repository,
    runId,
    attempt,
    token: env.GITHUB_TOKEN,
    url: `https://api.github.com/repos/${repository}/actions/runs/${runId}/attempts/${attempt}/jobs?per_page=100`,
    runUrl: `https://api.github.com/repos/${repository}/actions/runs/${runId}`,
  };
}

/** An absent job may still be queued; it can never produce a successful result. */
export function inspectProducerJobs(payload, config) {
  if (
    !payload ||
    !Array.isArray(payload.jobs) ||
    !Number.isSafeInteger(payload.total_count) ||
    payload.total_count < 0 ||
    payload.total_count > 100 ||
    payload.total_count !== payload.jobs.length
  )
    reject("schema", "Incomplete or malformed producer job inventory.");
  const selected = new Map();
  const ids = new Set();
  let headSha;
  for (const job of payload.jobs) {
    if (!job || typeof job.name !== "string") reject("schema", "Malformed workflow job inventory.");
    if (!PRODUCER_NAMES.includes(job.name)) continue;
    if (
      selected.has(job.name) ||
      !positiveInteger(job.id) ||
      ids.has(job.id) ||
      job.run_id !== config.runId ||
      job.run_url !== config.runUrl ||
      job.run_attempt !== config.attempt ||
      typeof job.head_sha !== "string" ||
      !/^[a-f0-9]{40}$/.test(job.head_sha) ||
      (headSha !== undefined && headSha !== job.head_sha)
    )
      reject("identity", "Producer identity does not match the current workflow attempt.");
    headSha = job.head_sha;
    ids.add(job.id);
    if (!["queued", "in_progress", "completed"].includes(job.status))
      reject("status", "Unknown producer job status.");
    if (
      (job.status === "completed" && typeof job.conclusion !== "string") ||
      (job.status !== "completed" && job.conclusion !== null)
    )
      reject("status", "Producer completion status is malformed.");
    selected.set(job.name, job);
  }
  const jobs = [...selected.values()];
  if (jobs.some((job) => job.status === "completed" && job.conclusion !== "success"))
    reject("producer", "A required verification producer did not succeed.");
  const completed = jobs.filter((job) => job.status === "completed").length;
  return {
    ready: selected.size === PRODUCER_NAMES.length && completed === PRODUCER_NAMES.length,
    completed,
  };
}

async function readInventory(fetcher, config, timeoutMs) {
  let response;
  try {
    response = await fetcher(config.url, {
      method: "GET",
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${config.token}`,
        "User-Agent": "TechERP-CI-verification",
        "X-GitHub-Api-Version": "2022-11-28",
      },
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    reject("api", "Unable to read the current workflow attempt.");
  }
  if (response.status !== 200 || /rel="?next"?/.test(response.headers.get("link") ?? "")) {
    await response.body?.cancel();
    reject("api", "The workflow attempt response is unavailable or incomplete.");
  }
  let reader;
  try {
    reader = response.body?.getReader();
    if (!reader) reject("schema", "The workflow attempt response has no body.");
    const chunks = [];
    let size = 0;
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > MAX_BODY_BYTES) {
        await reader.cancel();
        reject("schema", "The workflow attempt response exceeds its size limit.");
      }
      chunks.push(chunk.value);
    }
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch (error) {
    if (error instanceof ProducerGateError) throw error;
    reject("schema", "Unable to decode the workflow attempt response.");
  } finally {
    reader?.releaseLock();
  }
}

export async function waitForVerificationProducers(
  config,
  {
    fetcher = fetch,
    now = () => performance.now(),
    sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    maxWaitMs = MAX_WAIT_MS,
    pollMs = 5000,
    onProgress = () => {},
  } = {},
) {
  const bound = parseProducerConfig({
    GITHUB_REPOSITORY: config?.repository,
    GITHUB_RUN_ID: String(config?.runId),
    GITHUB_RUN_ATTEMPT: String(config?.attempt),
    GITHUB_TOKEN: config?.token,
  });
  if (config.url !== bound.url || config.runUrl !== bound.runUrl)
    reject("configuration", "Producer API destination does not match the bound workflow.");
  config = bound;
  if (
    !Number.isFinite(maxWaitMs) ||
    maxWaitMs <= 0 ||
    maxWaitMs > MAX_WAIT_MS ||
    !Number.isFinite(pollMs) ||
    pollMs < 1 ||
    pollMs > 30000
  )
    reject("configuration", "Invalid producer verification wait bounds.");
  const started = now();
  if (!Number.isFinite(started)) reject("clock", "Invalid producer verification clock.");
  let previousTime = started;
  let previousCompleted = -1;
  while (true) {
    const current = now();
    if (!Number.isFinite(current) || current < previousTime)
      reject("clock", "Invalid producer verification clock.");
    previousTime = current;
    const remaining = maxWaitMs - (current - started);
    if (remaining <= 0)
      reject("timeout", "Verification producers did not finish within the wait limit.");
    const inventory = await readInventory(
      fetcher,
      config,
      Math.max(1, Math.min(15000, Math.ceil(remaining))),
    );
    const result = inspectProducerJobs(inventory, config);
    const afterRequest = now();
    if (!Number.isFinite(afterRequest) || afterRequest < previousTime)
      reject("clock", "Invalid producer verification clock.");
    previousTime = afterRequest;
    if (afterRequest - started >= maxWaitMs)
      reject("timeout", "Verification producers did not finish within the wait limit.");
    if (result.ready) return { shards: "success", types: "success" };
    if (result.completed !== previousCompleted) {
      onProgress(result.completed);
      previousCompleted = result.completed;
    }
    await sleep(Math.min(pollMs, Math.max(1, maxWaitMs - (afterRequest - started))));
  }
}

export async function runCli(env = process.env, dependencies = {}) {
  const write = dependencies.write ?? appendFileSync;
  const log = dependencies.log ?? console.log;
  const errorLog = dependencies.errorLog ?? console.error;
  const output = env.GITHUB_OUTPUT;
  const safeOutput = typeof output === "string" && output.length > 0 && !/[\r\n\0]/.test(output);
  try {
    if (!safeOutput) reject("configuration", "The producer step output file is unavailable.");
    const config = parseProducerConfig(env);
    const result = await waitForVerificationProducers(config, {
      ...dependencies,
      onProgress: (completed) =>
        log(`Waiting for current-attempt verification producers: ${completed}/5 completed.`),
    });
    write(output, `shards=${result.shards}\ntypes=${result.types}\n`);
    log("All five current-attempt verification producers succeeded.");
    return 0;
  } catch (error) {
    if (safeOutput) {
      try {
        write(output, "shards=failure\ntypes=failure\n");
      } catch {
        /* A failed output write cannot create success. */
      }
    }
    errorLog(error instanceof ProducerGateError ? error.message : "Producer verification failed.");
    return 1;
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)
  process.exitCode = await runCli();
