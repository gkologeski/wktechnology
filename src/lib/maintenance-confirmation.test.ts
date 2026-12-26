import {vi,it,expect} from 'vitest';
const admin=vi.hoisted(()=>({rpc:vi.fn(),from:vi.fn()}));
vi.mock("@/integrations/supabase/client.server",()=>({supabaseAdmin:admin}));
import {runCronWithLogging} from "./cron-observability.server";
import {processEvent} from "./whatsapp/webhook-processor.server";
it("retains pending inbound without attempts on unavailable gate",async()=>{
 const db={rpc:vi.fn().mockRejectedValue(Error()),from:vi.fn()};
 expect(await processEvent(db,{} as never)).toBe(false);
 expect(db.from).not.toHaveBeenCalled();
});
it.each(["missing","lost","wrong","confirmed"])("cron %s",async mode=>{
 admin.rpc.mockResolvedValue({data:mode==="missing"?null:{admitted:true,log_id:"fake"},error:null});
 const q={update:vi.fn().mockReturnThis(),eq:vi.fn().mockReturnThis(),is:vi.fn().mockReturnThis(),select:vi.fn().mockReturnThis(),single:async()=>{
 if(mode==="lost")throw Error();
 return {data:{id:mode==="wrong"?"other":"fake",status:"success",finished_at:new Date().toISOString()},error:null}
 }};
 admin.from.mockReturnValue(q);
 const fn=vi.fn(async()=>({count:0}));
 const result=await runCronWithLogging("fake",fn);
 expect(fn).toHaveBeenCalledTimes(mode==="missing"?0:1);
 expect(result.status).toBe(mode==="confirmed"?"success":"error");
});
