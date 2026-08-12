import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { getDatabase } from "@/lib/db";
import { createEntraConnection } from "@/lib/entra-directory";

export async function GET(request:Request) {
  const url=new URL(request.url), state=url.searchParams.get("state"), tenant=url.searchParams.get("tenant"), consent=url.searchParams.get("admin_consent");
  const destination=new URL("/admin/hierarchy/entra",process.env.APP_URL || url.origin);
  if (!state || !tenant || consent!=="True") { destination.searchParams.set("error",url.searchParams.get("error_description") || "Microsoft administrator consent was not completed."); return NextResponse.redirect(destination); }
  const sql=getDatabase(), stateHash=createHash("sha256").update(state).digest("hex");
  const [record]=await sql<Array<{organizationId:string;userId:string}>>`DELETE FROM entra_oauth_states WHERE state_hash=${stateHash} AND expires_at>now() RETURNING organization_id AS "organizationId",user_id AS "userId"`;
  if (!record) { destination.searchParams.set("error","This Microsoft connection request expired. Please start again."); return NextResponse.redirect(destination); }
  try {
    await createEntraConnection(record.organizationId,record.userId,tenant,"Microsoft Entra");
    destination.searchParams.set("connected","1");
  } catch(error) { destination.searchParams.set("error",error instanceof Error?error.message:"Microsoft connection failed."); }
  return NextResponse.redirect(destination);
}
