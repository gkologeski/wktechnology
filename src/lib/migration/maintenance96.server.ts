import { createServerOnlyFn } from "@tanstack/react-start";
import { AsyncLocalStorage } from "node:async_hooks";
import {
  CANONICAL_APP_ORIGIN,
  PRODUCTION_APP_HOSTS,
  GOOGLE_OAUTH_ORIGIN,
  INSTITUTIONAL_SITE_ORIGINS,
} from "@/lib/platform-domains";

// Only arm after independent event routing and drain of prior admissions.
// One absolute UTC interval, never extended on restart. No client overrides.
export function maintenanceResponse(now = Date.now()): Response | undefined {
  // Retention expiry is never a transfer of write authority. Disarm only
  // after fencing the destination and reconciling any writes made there.
  const cut = process.env.TECHERP_CUTOVER_UTC;
  if (cut !== undefined) {
    const until = "2026-12-31T19:04:00.000Z";
    const from = Date.parse(cut.split("/")[0]);
    const valid =
      Number.isFinite(from) &&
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
  const valid =
    parts.length === 2 &&
    parts.every((s, i) => {
      const t = i ? end : start;
      return Number.isFinite(t) && new Date(t).toISOString() === s;
    }) &&
    end > start &&
    end - start <= 270000;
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
  if ((getIntake().getStore() || maintenanceResponse()) && !verificationRead(input, init))
    throw new Error("TECHERP_MAINTENANCE");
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
const getIntake = createServerOnlyFn(() => (intake ??= new AsyncLocalStorage<Intake>()));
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
  if (
    url.pathname === "/rest/v1/quotes" &&
    (url.searchParams.get("select") !== "workspace_id" ||
      !/^eq[.][0-9a-f-]{36}$/i.test(url.searchParams.get("id") ?? "") ||
      [...url.searchParams].length !== 2)
  )
    return false;
  return (
    url.origin === new URL(process.env.SUPABASE_URL).origin &&
    state.tables.some((table) => url.pathname === "/rest/v1/" + table)
  );
}
// Only navigate to the new primary. No handler, credential or write is forwarded.
const legacyPageRoots: ReadonlySet<string> = new Set([
  "accept-employment",
  "accept-invite",
  "admin",
  "agents",
  "ajuda",
  "analytics",
  "ats",
  "ats-dashboard",
  "auth",
  "book",
  "briefing",
  "campaigns",
  "candidates",
  "careers",
  "catalog",
  "communications",
  "companies",
  "compliance",
  "contacts",
  "contract-acceptance",
  "contracts",
  "copilot",
  "dashboard",
  "dashboards",
  "deals",
  "dei-analytics",
  "dpa",
  "files",
  "finance",
  "forms",
  "fraud-flags",
  "home",
  "hunting",
  "inbox",
  "insights",
  "integrations",
  "interview",
  "interview-kits",
  "invoices",
  "jobs",
  "kb",
  "landing-pages",
  "leads",
  "login",
  "lp",
  "marketplace",
  "match-scores",
  "meet",
  "meetings",
  "minuta",
  "modules",
  "my-bug-reports",
  "notes",
  "notetaker",
  "notifications",
  "offer",
  "offers",
  "onboarding",
  "people",
  "pipelines",
  "portal",
  "privacy",
  "projects",
  "proposal",
  "proposals",
  "prospecting",
  "qa",
  "quote",
  "refer",
  "refund",
  "reports",
  "reset-password",
  "role-profile",
  "sales",
  "schedule",
  "scheduling",
  "scorecards",
  "services",
  "settings",
  "sign",
  "signup",
  "sitemap.xml",
  "sourcing",
  "stage-emails",
  "survey",
  "survey-builder",
  "surveys",
  "tasks",
  "technical-scope",
  "terms",
  "tickets",
  "unipile-connected",
  "unsubscribe",
  "verify",
  "wa",
  "widget",
  "workspace",
]);
function legacyNavigation(req: Request): Response | undefined {
  if (
    !["GET", "HEAD"].includes(req.method) ||
    !["retention-only", "navigation-only"].includes(process.env.TECHERP_LEGACY_MODE ?? "")
  )
    return;
  const url = new URL(req.url);
  if (
    url.protocol !== "https:" ||
    url.port ||
    url.username ||
    url.password ||
    !PRODUCTION_APP_HOSTS.has(url.hostname) ||
    url.origin === CANONICAL_APP_ORIGIN ||
    /%2f|%5c|%(?:0[0-9a-f]|1[0-9a-f]|7f)/i.test(url.pathname) ||
    url.pathname.includes("//")
  )
    return;
  const root = url.pathname.split("/")[1];
  const documentRead =
    /^\/api\/public\/(?:quotes|proposals)\/[A-Za-z0-9_-]{1,256}\/pdf$/.test(url.pathname) ||
    /^\/api\/public\/contract-drafts\/[A-Za-z0-9_-]{1,256}\/proposal-pdf$/.test(url.pathname) ||
    /^\/api\/public\/contract-acceptance\/[A-Za-z0-9_-]{1,256}\/attachments\/[a-f0-9-]{36}$/i.test(
      url.pathname,
    );
  const sharedFileRead = /^\/api\/public\/files\/[A-Za-z0-9_-]{1,256}$/.test(url.pathname);
  if (url.pathname !== "/" && !legacyPageRoots.has(root) && !documentRead && !sharedFileRead)
    return;
  return new Response(null, {
    status: 302,
    headers: {
      Location: CANONICAL_APP_ORIGIN + url.pathname + url.search,
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
    },
  });
}

export const route96 = createServerOnlyFn(async (req: Request, run: () => Promise<Response>) => {
  const blocked = maintenanceResponse();
  if (!blocked) return run();
  const navigation = legacyNavigation(req);
  if (navigation) return navigation;
  const path = new URL(req.url).pathname;
  const post = req.method === "POST";
  const get = req.method === "GET";
  // Explicit navigation-only contingency. Never issue a tracking receipt.
  if (
    get &&
    process.env.TECHERP_LEGACY_MODE === "navigation-only" &&
    Date.now() >= Date.parse("2027-01-01T19:03:45Z") &&
    ["https://wktechnology.lovable.app", CANONICAL_APP_ORIGIN].includes(new URL(req.url).origin)
  ) {
    const match = /^\/api\/public\/email\/click\/([a-f0-9-]{36})$/i.exec(path);
    if (match) {
      const args = new URL(req.url).searchParams;
      const raw = args.get("u"),
        sig = args.get("s");
      if (!raw || !sig || [...args].length !== 2 || !/^[a-f0-9]{32}$/.test(sig)) return blocked;
      try {
        const { verifyTrackedUrl } = await import("@/lib/tracked-signature.server");
        if (!verifyTrackedUrl(match[1], raw, sig)) return blocked;
        const dest = new URL(raw);
        if (dest.protocol !== "https:" || dest.username || dest.password || dest.port)
          return blocked;
        if (
          dest.hostname === new URL(GOOGLE_OAUTH_ORIGIN).hostname &&
          /^\/quote\/[a-zA-Z0-9_-]{16,128}$/.test(dest.pathname) &&
          !dest.search &&
          !dest.hash
        )
          dest.hostname = "techerp-prod.pages.dev";
        else if (
          ![
            "facebook.com",
            "www.instagram.com",
            "www.linkedin.com",
            ...INSTITUTIONAL_SITE_ORIGINS.map((origin) => new URL(origin).hostname).filter(
              (host) => !host.startsWith("www."),
            ),
          ].includes(dest.hostname)
        )
          return blocked;
        return new Response(null, {
          status: 302,
          headers: {
            Location: dest.href,
            "Cache-Control": "no-store",
            "Referrer-Policy": "no-referrer",
          },
        });
      } catch {
        return blocked;
      }
    }
  }
  const tables: string[] = [];
  if (post && path === "/api/public/forsign/webhook") tables.push("forsign_connections");
  else if (post && path === "/api/public/payments/webhook") tables.push("quotes");
  else if (post && /^\/api\/public\/whatsapp\/cloud\/[a-f0-9-]{36}$/i.test(path))
    tables.push("wa_cloud_connections", "wa_cloud_numbers");
  else if (
    !(post && /^\/api\/public\/(whatsapp|payments|unipile)\/webhook$/.test(path)) &&
    !(get && /^\/api\/public\/email\/(pixel|click)\/[a-f0-9-]{36}(\.gif)?$/i.test(path)) &&
    !((get || post) && /^\/api\/public\/email\/unsubscribe\/[a-zA-Z0-9_-]{1,256}$/.test(path))
  )
    return blocked;
  const state = { tables, confirmed: false };
  return getIntake().run(state, async () => {
    try {
      const response = await run();
      // Only rewrite the signed handler's final redirect after durable retention.
      // Never redirect from the caller's query string or forward credentials.
      if (
        state.confirmed &&
        get &&
        response.status === 302 &&
        /^\/api\/public\/email\/click\/[a-f0-9-]{36}$/i.test(path)
      ) {
        const target = new URL(response.headers.get("Location") ?? "");
        if (
          target.origin === GOOGLE_OAUTH_ORIGIN &&
          !target.username &&
          !target.password &&
          /^\/quote\/[a-zA-Z0-9_-]{16,128}$/.test(target.pathname) &&
          !target.search &&
          !target.hash
        ) {
          return new Response(null, {
            status: 302,
            headers: {
              Location: "https://techerp-prod.pages.dev" + target.pathname,
              "Cache-Control": "no-store",
              "Referrer-Policy": "no-referrer",
            },
          });
        }
      }
      return state.confirmed || response.status >= 400 ? response : blocked;
    } catch {
      return blocked;
    }
  });
});
