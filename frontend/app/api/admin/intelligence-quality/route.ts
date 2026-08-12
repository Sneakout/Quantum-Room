import {NextResponse} from "next/server";
import {getDatabase} from "@/lib/db";
import {getSession} from "@/lib/session";

export async function GET(){
  const session=await getSession();
  if(!session||!["owner","admin"].includes(session.role))return NextResponse.json({error:"Administrator access required."},{status:403});
  const sql=getDatabase();
  const [runs,corrections]=await Promise.all([
    sql`SELECT model,prompt_id AS "promptId",prompt_version AS "promptVersion",count(*)::int AS runs,count(*) FILTER(WHERE status='failed')::int AS failures,round(avg(latency_ms))::int AS "averageLatencyMs",percentile_cont(.95) WITHIN GROUP(ORDER BY latency_ms)::int AS "p95LatencyMs",COALESCE(sum(estimated_cost_usd),0)::float AS "estimatedCostUsd" FROM meeting_intelligence_runs WHERE organization_id=${session.organizationId} GROUP BY model,prompt_id,prompt_version ORDER BY max(started_at) DESC`,
    sql`SELECT model,prompt_version AS "promptVersion",correction_type AS "correctionType",count(*)::int AS count FROM intelligence_human_corrections WHERE organization_id=${session.organizationId} GROUP BY model,prompt_version,correction_type ORDER BY model,prompt_version,correction_type`,
  ]);
  return NextResponse.json({runs,corrections});
}
