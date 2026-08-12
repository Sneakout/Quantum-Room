import "server-only";

import { createHash } from "node:crypto";
import { z } from "zod";
import { getDatabase } from "@/lib/db";
import { evaluateMeetingAuthority } from "@/lib/authority-reasoning";
import { emitAgentEvent } from "@/lib/agent-runtime";
import type { AppSession } from "@/lib/session";
import { estimateIntelligenceCost, intelligenceModel, MEETING_INTELLIGENCE_PROMPT } from "@/lib/intelligence-prompts";

const outcomeSchema = z.object({
  type: z.enum(["decision", "action", "question", "risk"]),
  title: z.string().min(2).max(240),
  details: z.string(),
  ownerName: z.string(),
  dueDate: z.string(),
  confidence: z.number().min(0).max(1),
  evidenceSegmentIds: z.array(z.string().uuid()).min(1),
});
const resultSchema = z.object({
  summary: z.string().min(2),
  outcomes: z.array(outcomeSchema).max(40),
});

export type IntelligenceResult = z.infer<typeof resultSchema>;

export async function generateMeetingIntelligence(meetingId: string, session: AppSession) {
  const sql = getDatabase();
  const segments = await sql<Array<{ id: string; speakerName: string; text: string; startTimeMs: string }>>`
    SELECT ts.id, u.name AS "speakerName", ts.text, ts.start_time_ms::text AS "startTimeMs"
    FROM transcript_segments ts JOIN users u ON u.id = ts.speaker_user_id
    WHERE ts.meeting_id = ${meetingId} AND ts.organization_id = ${session.organizationId}
    ORDER BY ts.start_time_ms, ts.sequence_number
  `;
  if (!segments.length) throw new Error("This meeting has no transcript to analyze.");
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) throw new Error("OpenAI intelligence is not configured.");
  const model = intelligenceModel();
  const fingerprint = createHash("sha256").update(JSON.stringify(segments)).digest("hex");
  const [run] = await sql<Array<{ id: string }>>`
    INSERT INTO meeting_intelligence_runs
      (meeting_id, organization_id, requested_by, model, transcript_fingerprint, prompt_id, prompt_version)
    VALUES (${meetingId}, ${session.organizationId}, ${session.userId}, ${model}, ${fingerprint}, ${MEETING_INTELLIGENCE_PROMPT.id}, ${MEETING_INTELLIGENCE_PROMPT.version})
    RETURNING id
  `;

  try {
    const startedAt=Date.now();
    const response = await fetch("https://api.openai.com/v1/responses", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model,
        store: false,
        input: [
          { role: "system", content: MEETING_INTELLIGENCE_PROMPT.system },
          { role: "user", content: segments.map((s) => `[${s.id}] ${s.speakerName} (${s.startTimeMs}ms): ${s.text}`).join("\n") },
        ],
        text: { format: { type: "json_schema", name: "meeting_intelligence", strict: true, schema: {
          type: "object", additionalProperties: false, required: ["summary", "outcomes"], properties: {
            summary: { type: "string" }, outcomes: { type: "array", items: { type: "object", additionalProperties: false,
              required: ["type", "title", "details", "ownerName", "dueDate", "confidence", "evidenceSegmentIds"],
              properties: { type: { enum: ["decision", "action", "question", "risk"] }, title: { type: "string" }, details: { type: "string" }, ownerName: { type: "string" }, dueDate: { type: "string" }, confidence: { type: "number" }, evidenceSegmentIds: { type: "array", minItems: 1, items: { type: "string" } } }
            } }
          }
        } } },
      }),
      signal: AbortSignal.timeout(90_000),
    });
    const body = await response.json() as { output?: Array<{ content?: Array<{ type: string; text?: string; refusal?: string }> }>; error?: { message?: string };usage?:{input_tokens?:number;output_tokens?:number} };
    if (!response.ok) throw new Error(body.error?.message ?? "Meeting analysis failed.");
    const item = body.output?.flatMap((output) => output.content ?? []).find((content) => content.type === "output_text");
    if (!item?.text) throw new Error("Meeting analysis returned no usable result.");
    const parsed = resultSchema.parse(JSON.parse(item.text));
    const inputTokens=body.usage?.input_tokens??0,outputTokens=body.usage?.output_tokens??0,latencyMs=Date.now()-startedAt,cost=estimateIntelligenceCost(model,inputTokens,outputTokens).estimatedUsd;
    const validIds = new Set(segments.map((segment) => segment.id));
    for (const outcome of parsed.outcomes) {
      if (outcome.evidenceSegmentIds.some((id) => !validIds.has(id))) throw new Error("Analysis cited evidence outside this transcript.");
    }

    await sql.begin(async (tx) => {
      await tx`DELETE FROM meeting_outcomes WHERE meeting_id = ${meetingId} AND status = 'draft'`;
      await tx`INSERT INTO meeting_summaries (meeting_id, organization_id, run_id, summary_text)
        VALUES (${meetingId}, ${session.organizationId}, ${run.id}, ${parsed.summary})
        ON CONFLICT (meeting_id) DO UPDATE SET run_id = EXCLUDED.run_id, summary_text = EXCLUDED.summary_text,
          status = 'draft', confirmed_by = NULL, confirmed_at = NULL, updated_at = now()`;
      for (const [index, outcome] of parsed.outcomes.entries()) {
        const dueDate = /^\d{4}-\d{2}-\d{2}$/.test(outcome.dueDate) ? outcome.dueDate : null;
        const [saved] = await tx<Array<{ id: string }>>`INSERT INTO meeting_outcomes
          (meeting_id, organization_id, run_id, type, title, details, owner_name, due_date, confidence, sort_order)
          VALUES (${meetingId}, ${session.organizationId}, ${run.id}, ${outcome.type}, ${outcome.title}, ${outcome.details}, ${outcome.ownerName || null}, ${dueDate}, ${outcome.confidence}, ${index}) RETURNING id`;
        for (const segmentId of outcome.evidenceSegmentIds) await tx`INSERT INTO meeting_outcome_evidence (outcome_id, transcript_segment_id) VALUES (${saved.id}, ${segmentId})`;
      }
      const liveConfirmed = await tx<Array<{id:string;type:string;title:string;details:string;ownerUserId:string|null;ownerName:string|null;dueDate:string|null;confidence:number}>>`SELECT li.id,li.type::text,li.title,li.details,li.owner_user_id AS "ownerUserId",u.name AS "ownerName",li.due_date::text AS "dueDate",li.confidence FROM live_intelligence_items li LEFT JOIN users u ON u.id=li.owner_user_id WHERE li.meeting_id=${meetingId} AND li.status='confirmed' AND li.type IN ('decision','action','question','risk','unresolved')`;
      for (const [offset,item] of liveConfirmed.entries()) { const type=item.type==="unresolved"?"question":item.type; const duplicate=await tx`SELECT id FROM meeting_outcomes WHERE meeting_id=${meetingId} AND lower(title)=lower(${item.title})`; if(duplicate.length)continue; const [saved]=await tx<Array<{id:string}>>`INSERT INTO meeting_outcomes(meeting_id,organization_id,run_id,type,title,details,owner_user_id,owner_name,due_date,confidence,status,sort_order,confirmed_by,confirmed_at) SELECT ${meetingId},${session.organizationId},${run.id},${type},${item.title},${item.details},${item.ownerUserId},${item.ownerName},${item.dueDate},${item.confidence},'confirmed',${parsed.outcomes.length+offset},confirmed_by,confirmed_at FROM live_intelligence_items WHERE id=${item.id} RETURNING id`; await tx`INSERT INTO meeting_outcome_evidence(outcome_id,transcript_segment_id) SELECT ${saved.id},transcript_segment_id FROM live_intelligence_evidence WHERE item_id=${item.id} ON CONFLICT DO NOTHING`; }
      await tx`UPDATE meeting_intelligence_runs SET status = 'completed', input_tokens=${inputTokens}, output_tokens=${outputTokens}, latency_ms=${latencyMs}, estimated_cost_usd=${cost}, completed_at = now() WHERE id = ${run.id}`;
      await tx`UPDATE meetings SET status = 'review_required', actual_end = COALESCE(actual_end, now()), updated_at = now() WHERE id = ${meetingId}`;
      await tx`INSERT INTO meeting_audit_events (meeting_id, actor_user_id, event_type, details) VALUES (${meetingId}, ${session.userId}, 'intelligence.generated', ${tx.json({ runId: run.id, outcomeCount: parsed.outcomes.length,model,promptVersion:MEETING_INTELLIGENCE_PROMPT.version,latencyMs,inputTokens,outputTokens,estimatedCostUsd:cost })})`;
    });
    await evaluateMeetingAuthority(meetingId,session.organizationId,session.userId);
    await emitAgentEvent({organizationId:session.organizationId,eventKey:"meeting.record.generated",payload:{meetingId},actorUserId:session.userId,idempotencyKey:`meeting-record:${meetingId}:${fingerprint}`});
    return parsed;
  } catch (error) {
    const message = error instanceof Error ? error.message : "Meeting analysis failed.";
    await sql`UPDATE meeting_intelligence_runs SET status = 'failed', error_message = ${message.slice(0, 1000)}, completed_at = now() WHERE id = ${run.id}`;
    throw error;
  }
}
