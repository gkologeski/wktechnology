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
  if (new URL(req.url).pathname === "/api/private/storage-proof-91") {
    const deny = () => new Response(null,{status:404});
    if (req.method !== "POST" || new URL(req.url).search || Date.now() >= 1798480105014 || maintenanceResponse()) return deny();
    const ticket=req.headers.get("authorization") ?? "";
    if (!/^Bearer [a-f0-9]{64}$/.test(ticket)) return deny();
    const { createHash }=await import("node:crypto");
    if (createHash("sha256").update(ticket).digest("hex") !== "cdd0a1c03fad3d06d9fb700f9693b0490d2c854389c6eac2cb4878f2e1e5aa37") return deny();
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

    const mode=req.headers.get("x-proof");
    const report:Record<string,number>={stage:0};
    const reply=()=>Response.json(report,{headers:{"Cache-Control":"no-store"}});
    if(mode==="check")return reply();
    if(mode!=="run"&&mode!=="clean")return deny();
    const id="techerp-test-5f245443c1fed324dd975f48",file="proof.txt";
    const key=process.env.SUPABASE_SERVICE_ROLE_KEY,root=process.env.SUPABASE_URL;
    if(!key||!root||new URL(root).protocol!=="https:")return deny();
    const bucket="/bucket/"+id,obj="/object/"+id,path=obj+"/"+file;
    const call=async(url:string,method="GET",body?:unknown)=>{
      const raw=typeof body==="string";
      const ctrl=new AbortController(),timer=setTimeout(()=>ctrl.abort(),7000);
      try{
        const res=await maintenanceFetch(new URL(root).origin+"/storage/v1"+url,{method,redirect:"manual",signal:ctrl.signal,
          headers:{apikey:key,Authorization:"Bearer "+key,Accept:"application/json",...(body===undefined?{}:raw?{"Content-Type":"text/plain","x-upsert":"true","Cache-Control":"no-store"}:{"Content-Type":"application/json"})},
          ...(body===undefined?{}:{body:raw?body as string:JSON.stringify(body)})});
        report.http=res.status;
        if(!res.ok)throw Error();
        return await res.text();
      }finally{clearTimeout(timer)}
    };
    const get=async()=>JSON.parse(await call(bucket));
    const version=(v:any)=>v.version??v.versionId??v.version_id;
    const marker=(v:any)=>v.is_delete_marker===true||v.isDeleteMarker===true;
    const versions=async()=>{
      const rows=JSON.parse(await call("/object/list/"+id,"POST",{prefix:"",limit:20,offset:0,noncurrentVersions:"include",deleteMarkers:"include"}));
      if(!Array.isArray(rows)||rows.length>6||rows.some(x=>x.name!==file))throw Error();
      return rows;
    };
    const check=(ok:boolean)=>{if(!ok)throw Error()};
    const remove=async(prefixes:unknown[])=>call(obj,"DELETE",{prefixes});
    const clean=async()=>{
      const b=await get();
      check(b.id===id&&b.public===false);
      const rows=await versions();
      if(rows.length){
        try {
          check(rows.every(v=>typeof version(v)==="string"&&version(v).length>0));
          await remove(rows.map(v=>({path:file,versionId:version(v)})));
        } catch {
          if((await versions()).length)await call(bucket+"/empty","POST",{});
        }
      }
      check((await versions()).length===0);
      await call(bucket,"DELETE",{});
      const all=JSON.parse(await call("/bucket"));
      check(Array.isArray(all)&&all.length>=26&&!all.some(x=>x.id===id));
      report.cleaned=1;
    };
    let owned=mode==="clean";
    try{
      if(mode==="run"){
        report.stage=1;
        const all=JSON.parse(await call("/bucket"));
        check(Array.isArray(all)&&all.length===26&&!all.some(x=>x.id===id));
        report.stage=2;
        await call("/bucket","POST",{id,name:id,public:false,versioning_status:"ENABLED",file_size_limit:1024,allowed_mime_types:["text/plain"]});
        owned=true;
        report.stage=3;
        const b=await get();
        check(b.id===id&&b.public===false&&(b.versioning_status??b.versioningStatus)==="ENABLED");
        report.enabled=1;
        report.stage=4;
        const a="test-A-91",z="test-B-91";
        await call(path,"POST",a);
        report.stage=5;
        await call(path,"POST",z);
        const two=await versions();
        report.count=two.length;
        check(two.length===2&&two.every(v=>typeof version(v)==="string")&&version(two[0])!==version(two[1]));
        report.stage=6;
        const read=(v:any)=>call(path+"?versionId="+encodeURIComponent(version(v)));
        const x=await read(two[0]),y=await read(two[1]);
        check((x===a&&y===z)||(x===z&&y===a));
        check(await call(path+"?cacheNonce=1")===z);
        report.overwrite=1;
        report.stage=7;
        await remove([file]);
        const three=await versions();
        check(three.length===3&&three.filter(marker).length===1);
        report.deleted=1;
        report.stage=8;
        const original=await read(x===a?two[0]:two[1]);
        check(original===a);
        await call(path,"POST",original);
        check(await call(path+"?cacheNonce=2")===a);
        report.restored=1;report.stage=9;
      }
    }catch(e){report.fault=e instanceof Error?["TypeError","SyntaxError","ReferenceError","RangeError","AbortError","TimeoutError","Error"].indexOf(e.name)+2:0;report.failed=1;report.failureHttp=report.http??0}
    finally{if(owned){try{await clean()}catch{report.cleaned=0}}}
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
