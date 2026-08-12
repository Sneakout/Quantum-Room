import { NextResponse } from "next/server";
import { getDatabase } from "@/lib/db";
import { runEntraSync } from "@/lib/entra-directory";

export async function POST(request:Request){
  if(!process.env.INTEGRATION_WORKER_SECRET||request.headers.get("authorization")!==`Bearer ${process.env.INTEGRATION_WORKER_SECRET}`)
    return NextResponse.json({error:"Unauthorized"},{status:401});
  const sql=getDatabase();
  const connections=await sql<Array<{id:string;organizationId:string;requestedBy:string;reconcile:boolean}>>`
    SELECT id,organization_id AS "organizationId",consented_by AS "requestedBy",
      (last_full_sync_at IS NULL OR last_full_sync_at<now()-interval '7 days') AS reconcile
    FROM entra_directory_connections
    WHERE status IN ('connected','error') AND consented_by IS NOT NULL
      AND (last_delta_sync_at IS NULL OR last_delta_sync_at<now()-interval '5 minutes')
    ORDER BY COALESCE(last_delta_sync_at,'epoch') LIMIT 10`;
  const results=[];
  for(const connection of connections){
    try{const result=await runEntraSync(connection.id,connection.organizationId,connection.requestedBy,connection.reconcile?"reconcile":"delta");results.push({connectionId:connection.id,ok:true,...result});}
    catch(error){results.push({connectionId:connection.id,ok:false,error:error instanceof Error?error.message:"Sync failed"});}
  }
  return NextResponse.json({processed:results.length,results});
}
