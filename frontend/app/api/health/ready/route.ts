import {NextResponse} from "next/server";
import {getDatabase} from "@/lib/db";

export async function GET(){
  const started=Date.now();
  try{
    const sql=getDatabase();await sql`SELECT 1`;
    const livekit=process.env.LIVEKIT_URL;if(!livekit)throw new Error("meeting_service_unconfigured");
    const healthUrl=livekit.replace(/^ws/,"http").replace(/\/$/,"");
    const response=await fetch(healthUrl,{signal:AbortSignal.timeout(3000)});if(!response.ok)throw new Error("meeting_service_unavailable");
    return NextResponse.json({status:"ready",latencyMs:Date.now()-started},{headers:{"Cache-Control":"no-store"}});
  }catch{return NextResponse.json({status:"not_ready"},{status:503,headers:{"Cache-Control":"no-store"}})}
}
