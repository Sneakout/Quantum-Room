import { NextResponse } from "next/server";
import { z } from "zod";
import { createManualAgentRun } from "@/lib/agent-runtime";
import { getDatabase } from "@/lib/db";
import { getSession } from "@/lib/session";

const requestSchema=z.object({configId:z.string().uuid(),payload:z.record(z.string(),z.unknown()).default({})});
export async function GET(){const s=await getSession();if(!s)return NextResponse.json({error:"Sign in required."},{status:401});const sql=getDatabase();const [configs,runs,artifacts,meetings]=await Promise.all([
 sql`SELECT c.id,COALESCE(c.display_name,a.name) AS name,a.key,a.description FROM organization_agent_configs c JOIN agent_definitions a ON a.id=c.agent_definition_id WHERE c.organization_id=${s.organizationId} AND c.enabled ORDER BY a.name`,
 sql`SELECT r.id,a.name,r.status,r.last_error AS "lastError",r.created_at AS "createdAt",r.completed_at AS "completedAt" FROM agent_runs r JOIN organization_agent_configs c ON c.id=r.config_id JOIN agent_definitions a ON a.id=c.agent_definition_id WHERE r.organization_id=${s.organizationId} AND r.requested_by=${s.userId} ORDER BY r.created_at DESC LIMIT 30`,
 sql`SELECT aa.id,aa.run_id AS "runId",aa.artifact_type AS "artifactType",aa.title,aa.content,aa.status,aa.authority_status AS "authorityStatus",aa.evidence_count AS "evidenceCount",aa.created_at AS "createdAt",m.title AS "meetingTitle" FROM agent_artifacts aa LEFT JOIN meetings m ON m.id=aa.meeting_id WHERE aa.organization_id=${s.organizationId} AND aa.created_for_user_id=${s.userId} ORDER BY aa.created_at DESC LIMIT 30`,
 sql`SELECT DISTINCT m.id,m.title FROM meetings m LEFT JOIN meeting_participants mp ON mp.meeting_id=m.id AND mp.user_id=${s.userId} WHERE m.organization_id=${s.organizationId} AND m.deleted_at IS NULL AND (${["owner","admin"].includes(s.role)} OR m.host_id=${s.userId} OR mp.user_id IS NOT NULL) ORDER BY m.title`
]);return NextResponse.json({configs,runs,artifacts,meetings})}
export async function POST(request:Request){const s=await getSession();if(!s)return NextResponse.json({error:"Sign in required."},{status:401});const parsed=requestSchema.safeParse(await request.json());if(!parsed.success)return NextResponse.json({error:"Choose an agent and provide valid input."},{status:400});try{const runId=await createManualAgentRun({organizationId:s.organizationId,configId:parsed.data.configId,userId:s.userId,payload:JSON.parse(JSON.stringify(parsed.data.payload))});return NextResponse.json({runId},{status:202})}catch(error){return NextResponse.json({error:error instanceof Error?error.message:"Agent could not be started."},{status:400})}}
