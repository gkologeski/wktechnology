import { createServerOnlyFn } from "@tanstack/react-start";
import { AsyncLocalStorage } from "node:async_hooks";

// Only arm after independent event routing and drain of prior admissions.
// One absolute UTC interval, never extended on restart. No client overrides.
export function maintenanceResponse(now = Date.now()): Response | undefined {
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
const temporaryCheck = createServerOnlyFn(async (req: Request): Promise<Response | undefined> => {
  if (new URL(req.url).pathname === "/api/private/storage-proof-90") {
    const deny = () => new Response(null,{status:404});
    if (req.method !== "POST" || new URL(req.url).search || Date.now() >= 1798478762719 || maintenanceResponse()) return deny();
    const ticket=req.headers.get("authorization") ?? "";
    if (!/^Bearer [a-f0-9]{64}$/.test(ticket)) return deny();
    const { createHash }=await import("node:crypto");
    if (createHash("sha256").update(ticket).digest("hex") !== "2fec995f08ff030de53e55d3de2d4df1f54cc58c3fe7f34d0fb511d22351c6dc") return deny();
    if (req.body) {
      const reader = req.body.getReader();
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const empty = await Promise.race([
          reader.read().then(part => part.done === true),
          new Promise<boolean>(resolve => { timer = setTimeout(() => resolve(false), 1000); }),
        ]);
        if (!empty) return deny();
      } catch {
        return deny();
      } finally {
        clearTimeout(timer);
        void reader.cancel().catch(() => {});
      }
    }

    const started=Date.now();
    let stage=1,http=0,mime=0;
    const reply=(obj:Record<string,number>)=>Response.json({stage,http,mime,elapsed:Date.now()-started,...obj},{headers:{"Cache-Control":"no-store"}});
    const ac=new AbortController();
    const timer=setTimeout(()=>ac.abort(),11000);
    try {
      const root=process.env.SUPABASE_URL;
      const key=process.env.SUPABASE_SERVICE_ROLE_KEY;
      if(!root||!key)return reply({missing:1});
      const base=new URL(root);
      if(base.protocol!=="https:"||base.username||base.password)return deny();
      const read=async(path:string)=>{
        const res=await maintenanceFetch(base.origin+"/storage/v1/bucket"+path,{method:"GET",
          headers:{apikey:key,Authorization:"Bearer "+key,Accept:"application/json"},
          signal:ac.signal,redirect:"manual"});
        http=res.status;
        mime=res.headers.get("content-type")?.includes("json")?1:res.headers.get("content-type")?.includes("html")?2:3;
        return res;
      };
      stage=2;
      const list=await read("");
      if(!list.ok)return reply({list:http});
      stage=3;
      const rows:unknown=await list.json();
      stage=4;
      if(!Array.isArray(rows)||!rows.length||rows.some(b=>!b||b.public!==false||typeof b.id!=="string"||!/^[-a-zA-Z0-9_]+$/.test(b.id)))return reply({shape:0});
      const status=(b:Record<string,unknown>)=>b.versioning_status??b.versioningStatus;
      const counts={list:list.status,total:rows.length,disabled:rows.filter(b=>status(b)==="DISABLED").length,
        enabled:rows.filter(b=>status(b)==="ENABLED").length,suspended:rows.filter(b=>status(b)==="SUSPENDED").length};
      stage=5;http=0;mime=0;
      const detail=await read("/"+encodeURIComponent(rows[0].id));
      if(!detail.ok)return reply(counts);
      stage=6;
      const b=await detail.json();
      stage=7;
      return reply({...counts,same:Number(b?.id===rows[0].id),explicit:Number(typeof status(b??{})==="string")});
    } catch(e) {
      const name=e instanceof Error?e.name:"";
      return reply({fault:ac.signal.aborted?1:e instanceof Error&&e.message==="TECHERP_MAINTENANCE"?2:
        ["TypeError","SyntaxError","ReferenceError","RangeError","AbortError","TimeoutError","Error"].indexOf(name)+4});
    } finally {clearTimeout(timer);}
  }
});
export async function route96(req: Request, run: () => Promise<Response>) {
  const proof = await temporaryCheck(req);
  if(proof)return proof;
  const blocked = maintenanceResponse();
  if (!blocked) return run();
  const path = new URL(req.url).pathname;
  const post = req.method === "POST";
  const get = req.method === "GET";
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
      return state.confirmed || response.status >= 400 ? response : blocked;
    } catch {
      return blocked;
    }
  });
}
