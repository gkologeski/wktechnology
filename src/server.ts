import { route96 } from "./lib/migration/maintenance96.server";
import { withServerTransport } from "./lib/restricted.server";
import "./lib/error-capture";

import { consumeLastCapturedError } from "./lib/error-capture";
import { renderErrorPage } from "./lib/error-page";

type ServerEntry = {
  fetch: (request: Request, env: unknown, ctx: unknown) => Promise<Response> | Response;
};

let serverEntryPromise: Promise<ServerEntry> | undefined;

async function getServerEntry(): Promise<ServerEntry> {
  if (!serverEntryPromise) {
    serverEntryPromise = import("@tanstack/react-start/server-entry").then(
      (m) => (m as { default?: ServerEntry }).default ?? (m as unknown as ServerEntry),
    );
  }
  return serverEntryPromise;
}

function brandedErrorResponse(): Response {
  return new Response(renderErrorPage(), {
    status: 500,
    headers: { "content-type": "text/html; charset=utf-8" },
  });
}

function isRequestAbort(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const value = error as { name?: unknown; message?: unknown; cause?: unknown };
  return (
    value.name === "AbortError" ||
    value.message === "This operation was aborted" ||
    value.message === "aborted" ||
    (value as { code?: unknown }).code === "ECONNRESET" ||
    (value.cause !== error && isRequestAbort(value.cause))
  );
}

function abortedRequestResponse(): Response {
  // The browser closed the connection during navigation/HMR. This is not an
  // application failure and must not be promoted to the global error screen.
  return new Response(null, { status: 204 });
}

function isCatastrophicSsrErrorBody(body: string, responseStatus: number): boolean {
  let payload: unknown;
  try {
    payload = JSON.parse(body);
  } catch {
    return false;
  }

  if (!payload || Array.isArray(payload) || typeof payload !== "object") {
    return false;
  }

  const fields = payload as Record<string, unknown>;
  const expectedKeys = new Set(["message", "status", "unhandled"]);
  if (!Object.keys(fields).every((key) => expectedKeys.has(key))) {
    return false;
  }

  return (
    fields.unhandled === true &&
    fields.message === "HTTPError" &&
    (fields.status === undefined || fields.status === responseStatus)
  );
}

// h3 swallows in-handler throws into a normal 500 Response with body
// {"unhandled":true,"message":"HTTPError"} — try/catch alone never fires for those.
async function normalizeCatastrophicSsrResponse(response: Response): Promise<Response> {
  if (response.status < 500) return response;
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.includes("application/json")) return response;

  const body = await response.clone().text();
  if (!isCatastrophicSsrErrorBody(body, response.status)) {
    return response;
  }

  const capturedError = consumeLastCapturedError();
  if (isRequestAbort(capturedError)) return abortedRequestResponse();

  console.error(capturedError ?? new Error(`h3 swallowed SSR error: ${body}`));
  return brandedErrorResponse();
}

export default {
  async fetch(request: Request, env: unknown, ctx: unknown) {
    return route96(request, async () => {
      try {
        const handler = await getServerEntry();
        const response = await withServerTransport(env, () => handler.fetch(request, env, ctx));
        return await normalizeCatastrophicSsrResponse(response);
      } catch (error) {
        if (isRequestAbort(error)) return abortedRequestResponse();
        console.error(error);
        return brandedErrorResponse();
      }
    });
  },
};
