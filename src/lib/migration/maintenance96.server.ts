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
  if (new URL(req.url).pathname === "/api/private/storage-proof-92") {
    const deny = () => new Response(null,{status:404});
    if (req.method !== "POST" || new URL(req.url).search || Date.now() >= 1798481077409 || maintenanceResponse()) return deny();
    const ticket=req.headers.get("authorization") ?? "";
    if (!/^Bearer [a-f0-9]{64}$/.test(ticket)) return deny();
    const { createHash }=await import("node:crypto");
    if (createHash("sha256").update(ticket).digest("hex") !== "45dcd1b00b6fab8516d3805f6793338f277655fa17a653b44aa7f8d51ffaf8eb") return deny();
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
    const allowed=new Set(["6ad2221bb9c6560d946caf7cce0a6788a96fc302bd554138ec60edb551cadf5f", "d69201fd01ec8d8d900da277a9a5bb01c0f7dbfc02f9bac1f5d09ad75790d518", "ade5dcd77aecce13f088e2d4fd2a766c5a3f7e02e56dd0f6bb1ff06d55fd0c00", "204b8cd0cdea5f6e3071c6f0d421ee95fde9bb53a50753525c6796c5bd454ce1", "df8484055091712a9871d27cf1a216a662e22b02104d7cfed90761d051838a94", "7126feb032a667b9ef84ab8c12d09afe81e104032cf251d0be898e1dfe2fe059", "4265a141a39b26e8c0a16640fe3757419a9b43a27943273c2c75f3240d3a3371", "f031a58c62f3db06f037089d65d1ae21333e489bfaedeef1e4c9586e1e8db4d3", "fd34db11540bb8c3d7dc9f7e98624cacd67b204ee36382d7ee2dcca79cea8cf3", "38d29af2531765def239d954ad00673d914651ee901625af5b6fe1c501969ac6", "21aabf080f563858937b571364bf0b4f37653ce42ea25c089f289299ac0717e5", "0d19af3db3a1857e6fd619ace4fb81e9afc31a27995e536a5cea37b50f1ff365", "95829ff09a332ebb8d08ee0221067ba91abfdcec796ece7852e0a98834fe612b", "a6a8b439f5d70c922519d2079372e0d99f9baf2c74bb05165d6be7b0402ccf8d", "0980e5d9a740c352f3cebb23e253ae675a73165761fc04e0181ddd838560d128", "e3d72fb327224ed160211f56f865825489e523dc3bcd9abd877667ee8859cba8", "e61edd65c5b787aa1cb24e62167eab07cfddf4c7b8d1d1963d06a63c68c5265b", "013d57f09f6dc50e2402b4f0d6f9223f1b3831243db4abe1ba281de124dbde1f", "2cbb8596670e411534179e96ad729aeb7d81793d5fdc436b54bddde3cf7d7e77", "77b1dca970808ff1512b4f9c8091561944c29f08f4275201c59e4def624da302", "516a815e127ed45c4af7a3b10617bfb51bc8703dcc36e1dc0bb3915520875e5f", "b578fcadc8fee4ca46d1780f58e12cc1005d4b48f13580c7e1cbe42905fbe1c2", "9338cdd48c104eca68017906fb57b4a2ed1e504f1b1fcd2775b2fba0e520ae76", "55743bcaf8cf00bc107777b44ffaadda1185bb65a441c0b8a5eca2bc95458d0d", "17cdcbb69b155d6984b05ef10822b4c65a2fc32ed1bca365f3a327217b04c1ae", "7ab55e36e6acd8349d620d10fa78800485f318ddd776fe4dcf9b1dbd6ecd9e6f"]);

    const mode=req.headers.get("x-proof");
    const out:Record<string,number>={stage:0,changed:0};
    const reply=()=>Response.json(out,{headers:{"Cache-Control":"no-store"}});
    const key=process.env.SUPABASE_SERVICE_ROLE_KEY,root=process.env.SUPABASE_URL;
    if(!key||!root||new URL(root).protocol!=="https:"||!["check","first","batch"].includes(mode??""))return deny();
    const call=async(path:string,body?:object)=>{
      const ctrl=new AbortController(),timer=setTimeout(()=>ctrl.abort(),8000);
      try{
        const res=await maintenanceFetch(new URL(root).origin+"/storage/v1/bucket"+path,{method:body?"PUT":"GET",redirect:"manual",signal:ctrl.signal,
          headers:{apikey:key,Authorization:"Bearer "+key,Accept:"application/json",...(body?{"Content-Type":"application/json"}:{})},
          ...(body?{body:JSON.stringify(body)}:{})});
        out.http=res.status;
        if(!res.ok)throw Error();
        return await res.json();
      }finally{clearTimeout(timer)}
    };
    const verify=(b:any)=>{
      if(!b||b.public!==false||typeof b.id!=="string"||!/^[-a-zA-Z0-9_]+$/.test(b.id)||
         !["DISABLED","ENABLED"].includes(b.versioning_status)||
         !allowed.has(createHash("sha256").update(JSON.stringify([b.id,b.file_size_limit,b.allowed_mime_types])).digest("hex")))throw Error();
    };
    const list=async()=>{
      const rows=await call("");
      if(!Array.isArray(rows)||rows.length!==26||new Set(rows.map(b=>b.id)).size!==26)throw Error();
      rows.forEach(verify);
      out.enabled=rows.filter(b=>b.versioning_status==="ENABLED").length;
      return rows;
    };
    try{
      out.stage=1;
      const rows=await list();
      if(mode==="check")return reply();
      if(mode==="batch"&&!out.enabled)throw Error();
      const todo=rows.filter(b=>b.versioning_status==="DISABLED").sort((a,b)=>Number(!!a.file_size_limit)-Number(!!b.file_size_limit));
      for(const row of todo.slice(0,mode==="first"?(out.enabled?0:1):5)){
        out.stage=2;
        const path="/"+encodeURIComponent(row.id);
        const b=await call(path);verify(b);
        if(b.id!==row.id||b.versioning_status!=="DISABLED")throw Error();
        out.stage=3;
        await call(path,{id:b.id,name:b.id,public:false,versioning_status:"ENABLED",
          ...(b.file_size_limit!=null?{file_size_limit:b.file_size_limit}:{}),
          ...(b.allowed_mime_types!=null?{allowed_mime_types:b.allowed_mime_types}:{})});
        out.stage=4;
        const after=await call(path);verify(after);
        if(after.id!==row.id||after.versioning_status!=="ENABLED")throw Error();
        out.changed++;
      }
      out.stage=5;await list();out.stage=6;
    }catch{out.failed=1}
    return reply();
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
