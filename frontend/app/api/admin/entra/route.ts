import { createHash, randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getDatabase } from "@/lib/db";
import { ENTRA_APPLICATION_PERMISSIONS } from "@/lib/entra-graph";
import { runEntraSync } from "@/lib/entra-directory";
import { getSession } from "@/lib/session";

async function admin() {
  const session=await getSession();
  return session && ["owner","admin"].includes(session.role) ? session:null;
}
const hashState=(state:string)=>createHash("sha256").update(state).digest("hex");

export async function GET() {
  const session=await admin();
  if (!session) return NextResponse.json({error:"Administrator access required."},{status:403});
  const sql=getDatabase();
  const [connections,runs,issues,counts]=await Promise.all([
    sql`SELECT c.id,c.tenant_id AS "tenantId",c.tenant_name AS "tenantName",c.status,c.extension_fields AS "extensionFields",c.sync_managers AS "syncManagers",c.sync_groups AS "syncGroups",c.last_full_sync_at AS "lastFullSyncAt",c.last_delta_sync_at AS "lastDeltaSyncAt",c.last_error AS "lastError",c.consented_at AS "consentedAt" FROM entra_directory_connections c WHERE c.organization_id=${session.organizationId} AND c.status<>'disconnected' ORDER BY c.created_at DESC`,
    sql`SELECT r.id,r.connection_id AS "connectionId",r.mode,r.status,r.counters,r.error,r.started_at AS "startedAt",r.completed_at AS "completedAt" FROM entra_sync_runs r WHERE r.organization_id=${session.organizationId} ORDER BY r.started_at DESC LIMIT 20`,
    sql`SELECT i.id,i.connection_id AS "connectionId",i.severity,i.object_type AS "objectType",i.external_id AS "externalId",i.code,i.message,i.created_at AS "createdAt" FROM entra_sync_issues i JOIN entra_directory_connections c ON c.id=i.connection_id WHERE c.organization_id=${session.organizationId} AND i.resolved_at IS NULL ORDER BY i.created_at DESC LIMIT 50`,
    sql`SELECT connection_id AS "connectionId",object_type AS "objectType",count(*)::int AS count FROM entra_directory_objects WHERE organization_id=${session.organizationId} AND deleted_at IS NULL GROUP BY connection_id,object_type`,
  ]);
  return NextResponse.json({configured:Boolean(process.env.MICROSOFT_ENTRA_CLIENT_ID && process.env.MICROSOFT_ENTRA_CLIENT_SECRET),permissions:ENTRA_APPLICATION_PERMISSIONS,connections,runs,issues,counts});
}

const body=z.discriminatedUnion("action",[
  z.object({action:z.literal("consent")}),
  z.object({action:z.literal("sync"),connectionId:z.string().uuid(),mode:z.enum(["full","delta","reconcile","preview"])}),
  z.object({action:z.literal("settings"),connectionId:z.string().uuid(),extensionFields:z.array(z.string().trim().regex(/^[A-Za-z_][A-Za-z0-9_.]{0,127}$/)).max(30),syncManagers:z.boolean(),syncGroups:z.boolean()}),
  z.object({action:z.literal("disconnect"),connectionId:z.string().uuid()}),
]);

export async function POST(request:Request) {
  const session=await admin();
  if (!session) return NextResponse.json({error:"Administrator access required."},{status:403});
  const parsed=body.safeParse(await request.json());
  if (!parsed.success) return NextResponse.json({error:parsed.error.issues[0]?.message || "Invalid Microsoft Entra request."},{status:400});
  const sql=getDatabase(), data=parsed.data;
  try {
    if (data.action==="consent") {
      const clientId=process.env.MICROSOFT_ENTRA_CLIENT_ID;
      if (!clientId || !process.env.MICROSOFT_ENTRA_CLIENT_SECRET) throw new Error("Configure the Microsoft Entra application credentials first.");
      const state=randomBytes(32).toString("base64url");
      const origin=process.env.APP_URL || new URL(request.url).origin;
      const redirectUri=new URL("/api/admin/entra/callback",origin).toString();
      await sql`DELETE FROM entra_oauth_states WHERE expires_at<now()`;
      await sql`INSERT INTO entra_oauth_states(state_hash,organization_id,user_id,expires_at) VALUES(${hashState(state)},${session.organizationId},${session.userId},now()+interval '15 minutes')`;
      const url=new URL("https://login.microsoftonline.com/common/adminconsent");
      url.searchParams.set("client_id",clientId); url.searchParams.set("redirect_uri",redirectUri); url.searchParams.set("state",state);
      return NextResponse.json({url:url.toString()});
    }
    const [owned]=await sql`SELECT id FROM entra_directory_connections WHERE id=${data.connectionId} AND organization_id=${session.organizationId} AND status<>'disconnected'`;
    if (!owned) return NextResponse.json({error:"Microsoft Entra connection was not found."},{status:404});
    if (data.action==="sync") return NextResponse.json(await runEntraSync(data.connectionId,session.organizationId,session.userId,data.mode));
    if (data.action==="settings") {
      await sql`UPDATE entra_directory_connections SET extension_fields=${data.extensionFields},sync_managers=${data.syncManagers},sync_groups=${data.syncGroups},updated_at=now() WHERE id=${data.connectionId}`;
      return NextResponse.json({ok:true});
    }
    await sql.begin(async tx=>{
      const [row]=await tx<Array<{sourceId:string}>>`UPDATE entra_directory_connections SET status='disconnected',updated_at=now() WHERE id=${data.connectionId} RETURNING source_id AS "sourceId"`;
      await tx`UPDATE organization_directory_sources SET status='disconnected',updated_at=now() WHERE id=${row.sourceId}`;
    });
    return NextResponse.json({ok:true});
  } catch(error) {
    return NextResponse.json({error:error instanceof Error?error.message:"Microsoft Entra request failed."},{status:400});
  }
}
