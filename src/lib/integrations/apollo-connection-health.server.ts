import type { SupabaseClient } from "@supabase/supabase-js";
import { assertActiveWorkspaceAdmin } from "@/lib/access-control/access-admin-guard.server";
import { apolloRawRequest } from "./apollo-gateway.server";

type Actor = { supabase: SupabaseClient; userId: string };

async function assertDiagnosticAccess(actor: Actor) {
  const workspace = await assertActiveWorkspaceAdmin(actor.supabase, actor.userId);
  if (workspace !== process.env.APOLLO_MOBILE_5000_WORKSPACE_ID) {
    throw new Error("Diagnóstico indisponível neste workspace.");
  }
}

export async function canDiagnoseApolloConnection(actor: Actor) {
  try {
    await assertDiagnosticAccess(actor);
    return true;
  } catch {
    return false;
  }
}

/** Fixed zero-credit authentication probe. Never logs or exposes the raw provider response. */
export async function diagnoseApolloConnection(actor: Actor) {
  if (!(await canDiagnoseApolloConnection(actor))) return "forbidden" as const;

  const key = process.env.APOLLO_API_KEY?.trim();
  if (!key) return "not_configured" as const;

  const deadline = AbortSignal.timeout(5_000);
  try {
    const reply = await apolloRawRequest("/api/v1/auth/health", key, {
      method: "GET",
      redirect: "error",
      signal: deadline,
    });
    if (reply.status === 401 || reply.status === 403) return "denied" as const;
    if (reply.status === 429) return "rate_limited" as const;
    if (!reply.ok) return "unexpected_response" as const;

    try {
      const payload: unknown = JSON.parse(reply.text);
      if (typeof payload === "object" && payload !== null && "is_logged_in" in payload) {
        if (payload.is_logged_in === true && "healthy" in payload && payload.healthy === true)
          return "authenticated" as const;
        if (payload.is_logged_in === false) return "denied" as const;
      }
    } catch {
      // A successful HTTP status without valid Apollo JSON is not proof of login.
    }
    return "unexpected_response" as const;
  } catch {
    return deadline.aborted ? ("timeout" as const) : ("connection_error" as const);
  }
}
