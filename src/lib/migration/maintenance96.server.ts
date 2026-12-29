import { createServerOnlyFn } from "@tanstack/react-start";
import { AsyncLocalStorage } from "node:async_hooks";

// Only arm after independent event routing and drain of prior admissions.
// One absolute UTC interval, never extended on restart. No client overrides.
export function maintenanceResponse(now = Date.now()): Response | undefined {
  // Retention expiry is never a transfer of write authority. Disarm only
  // after fencing the destination and reconciling any writes made there.
  const cut = process.env.TECHERP_CUTOVER_UTC;
  if (cut !== undefined) {
    const until = "2026-12-31T19:04:00.000Z";
    const from = Date.parse(cut.split("/")[0]);
    const valid = Number.isFinite(from) &&
      cut === new Date(from).toISOString() + "/" + until &&
      from >= Date.parse("2026-12-28T19:04:00Z") &&
      from + 49 * 3600000 <= Date.parse(until);
    if (!valid || !Number.isFinite(now) || now >= from) {
      return new Response("Manutenção temporária", {
        status: 503,
        headers: { "Cache-Control": "no-store", "Retry-After": "60" },
      });
    }
  }
  return windowResponse(process.env.TECHERP_MAINTENANCE_UTC, now);
}
function windowResponse(raw: string | undefined, now: number): Response | undefined {
  if (!raw) return;
  const parts = raw.split("/");
  const [start, end] = parts.map(Date.parse);
  const valid = parts.length === 2 && parts.every((s, i) => {
    const t = i ? end : start;
    return Number.isFinite(t) && new Date(t).toISOString() === s;
  }) && end > start && end - start <= 270000;
  if (valid && (now < start || now >= end)) return;
  return new Response("Manutenção temporária", {
    status: 503,
    headers: {
      "Cache-Control": "no-store",
      "Retry-After": valid ? String(Math.ceil((end - now) / 1000)) : "60",
    },
  });
}

// Evaluate at dispatch even for cached clients and requests started before the fence.
export const maintenanceFetch: typeof fetch = async (input, init) => {
  if ((getIntake().getStore() || maintenanceResponse()) && !verificationRead(input, init)) throw new Error("TECHERP_MAINTENANCE");
  const windowUTC = process.env.TECHERP_STORAGE_HOLD_UTC;
  if (windowUTC && windowResponse(windowUTC, Date.now())) {
    const req = input instanceof Request ? input : undefined;
    const method = (init?.method ?? req?.method ?? "GET").toUpperCase();
    const path = decodeURIComponent(new URL(req?.url ?? String(input)).pathname);
    if (!["GET", "HEAD"].includes(method) && /^\/+storage\/+v1(?:\/|$)/i.test(path)) {
      throw new Error("TECHERP_STORAGE_MAINTENANCE");
    }
  }
  return globalThis.fetch(input, init);
};

type Intake = { tables: string[]; confirmed: boolean };
let intake: AsyncLocalStorage<Intake> | undefined;
const getIntake = createServerOnlyFn(
  () => (intake ??= new AsyncLocalStorage<Intake>()),
);
export function captureOnly96() {
  return !!getIntake().getStore() || process.env.P2_CAPTURE_ONLY === "1";
}
export function confirm96() {
  const state = getIntake().getStore();
  if (state) state.confirmed = true;
}
function verificationRead(input: RequestInfo | URL, init?: RequestInit) {
  const state = getIntake().getStore();
  if (!state || !process.env.SUPABASE_URL) return false;
  const request = input instanceof Request ? input : undefined;
  if ((init?.method ?? request?.method ?? "GET") !== "GET") return false;
  const url = new URL(request?.url ?? String(input));
  if (url.pathname === "/rest/v1/quotes" && (url.searchParams.get("select") !== "workspace_id" ||
    !/^eq[.][0-9a-f-]{36}$/i.test(url.searchParams.get("id") ?? "") ||
    [...url.searchParams].length !== 2)) return false;
  return url.origin === new URL(process.env.SUPABASE_URL).origin &&
    state.tables.some(table => url.pathname === "/rest/v1/" + table);
}
export const route96 = createServerOnlyFn(async (req: Request, run: () => Promise<Response>) => {
  const blocked = maintenanceResponse();
  if (!blocked) return run();
  const path = new URL(req.url).pathname;
  const post = req.method === "POST";
  const get = req.method === "GET";
  // Explicit navigation-only contingency. Never issue a tracking receipt.
  if (get && process.env.TECHERP_LEGACY_MODE === "navigation-only" &&
      Date.now() >= Date.parse("2027-01-01T19:03:45Z") &&
      ["https://wktechnology.lovable.app", "https://app.wktechnology.com.br"].includes(new URL(req.url).origin)) {
    const match = /^\/api\/public\/email\/click\/([a-f0-9-]{36})$/i.exec(path);
    if (match) {
      const args = new URL(req.url).searchParams;
      const raw = args.get("u"), sig = args.get("s");
      if (!raw || !sig || [...args].length !== 2 || !/^[a-f0-9]{32}$/.test(sig))
        return blocked;
      try {
        const { verifyTrackedUrl } = await import("@/lib/tracked-signature.server");
        if (!verifyTrackedUrl(match[1], raw, sig)) return blocked;
        const dest = new URL(raw);
        if (dest.protocol !== "https:" || dest.username || dest.password || dest.port) return blocked;
        if (dest.hostname === "crm.wktechnology.com.br" &&
            /^\/quote\/[a-zA-Z0-9_-]{16,128}$/.test(dest.pathname) && !dest.search && !dest.hash)
          dest.hostname = "techerp-prod.pages.dev";
        else if (!["facebook.com","www.instagram.com","www.linkedin.com","wktechnology.com.br"].includes(dest.hostname))
          return blocked;
        return new Response(null, {status: 302,headers:{Location:dest.href,
          "Cache-Control":"no-store","Referrer-Policy":"no-referrer"}});
      } catch { return blocked; }
    }
  }
  const tables: string[] = [];
  if (post && path === "/api/public/forsign/webhook") tables.push("forsign_connections");
  else if (post && path === "/api/public/payments/webhook") tables.push("quotes");
  else if (post && /^\/api\/public\/whatsapp\/cloud\/[a-f0-9-]{36}$/i.test(path))
    tables.push("wa_cloud_connections","wa_cloud_numbers");
  else if (!(post && /^\/api\/public\/(whatsapp|payments|unipile)\/webhook$/.test(path)) &&
           !(get && /^\/api\/public\/email\/(pixel|click)\/[a-f0-9-]{36}(\.gif)?$/i.test(path)) &&
           !((get || post) && /^\/api\/public\/email\/unsubscribe\/[a-zA-Z0-9_-]{1,256}$/.test(path)))
    return blocked;
  const state = { tables, confirmed: false };
  return getIntake().run(state, async () => {
    try {
      const response = await run();
      // Only rewrite the signed handler's final redirect after durable retention.
      // Never redirect from the caller's query string or forward credentials.
      if (state.confirmed && get && response.status === 302 &&
          /^\/api\/public\/email\/click\/[a-f0-9-]{36}$/i.test(path)) {
        const target = new URL(response.headers.get("Location") ?? "");
        if (target.origin === "https://crm.wktechnology.com.br" && !target.username && !target.password &&
            /^\/quote\/[a-zA-Z0-9_-]{16,128}$/.test(target.pathname) && !target.search && !target.hash) {
          return new Response(null, { status: 302, headers: {
            Location: "https://techerp-prod.pages.dev" + target.pathname,
            "Cache-Control": "no-store", "Referrer-Policy": "no-referrer",
          } });
        }
      }
      return state.confirmed || response.status >= 400 ? response : blocked;
    } catch {
      return blocked;
    }
  });
});
