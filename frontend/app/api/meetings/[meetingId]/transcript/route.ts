import { NextResponse } from "next/server";
import { z } from "zod";
import { getDatabase } from "@/lib/db";
import { getAuthorizedMeeting } from "@/lib/meetings";
import { getSession } from "@/lib/session";
import { inspectTranscript, shouldUploadAudio } from "@/lib/transcript-quality";
import { createHash } from "node:crypto";

export const runtime = "nodejs";

const paramsSchema = z.object({ meetingId: z.string().uuid() });
const metadataSchema = z.object({
  clientChunkId: z.string().uuid(),
  startTimeMs: z.coerce.number().int().nonnegative(),
  endTimeMs: z.coerce.number().int().positive(),
  speechRatio: z.coerce.number().min(0).max(1).optional(),
  peakRms: z.coerce.number().min(0).max(1).optional(),
  language: z.enum(["en","es","fr","de","hi","ar","pt","ja","ko","zh"]).default("en"),
}).refine((data) => data.endTimeMs > data.startTimeMs && data.endTimeMs-data.startTimeMs<=30_000, {
  message: "Chunk end must be after start.",
});

type TranscriptRow = {
  id: string;
  speakerUserId: string;
  speakerName: string;
  text: string;
  startTimeMs: string;
  endTimeMs: string;
  isFinal: boolean;
  sequenceNumber: string;
  createdAt: Date;
};

type TranscriptActor = {
  meeting: { id: string; organizationId: string; title: string; agenda: string | null };
  userId: string | null;
  guestSessionId: string | null;
  speakerId: string;
  displayName: string;
};

async function resolveActor(request: Request, meetingId: string): Promise<TranscriptActor | null> {
  const session = await getSession();
  if (session) {
    const meeting = await getAuthorizedMeeting(meetingId, session);
    if (!meeting) return null;
    return { meeting: { id: meeting.id, organizationId: session.organizationId, title: meeting.title, agenda: meeting.agenda }, userId: session.userId, guestSessionId: null, speakerId: session.userId, displayName: session.displayName };
  }
  const token = request.headers.get("x-guest-token");
  const inviteId = request.headers.get("x-guest-invite");
  if (!token || !inviteId) return null;
  const sql = getDatabase();
  const rows = await sql<Array<{ guestSessionId: string; displayName: string; meetingId: string; organizationId: string; title: string; agenda: string | null }>>`
    SELECT gs.id AS "guestSessionId", gs.display_name AS "displayName",
      m.id AS "meetingId", m.organization_id AS "organizationId", m.title, m.agenda
    FROM meeting_guest_sessions gs
    JOIN meeting_guest_links gl ON gl.meeting_id=gs.meeting_id
    JOIN meetings m ON m.id=gs.meeting_id
    WHERE gs.meeting_id=${meetingId} AND gl.public_id::text=${inviteId} AND gl.enabled=true
      AND gs.token_hash=${createHash("sha256").update(token).digest("hex")}
      AND gs.status='admitted' AND gs.transcription_consented_at IS NOT NULL
      AND gs.expires_at>now()
  `;
  const row = rows[0];
  if (!row) return null;
  return { meeting: { id: row.meetingId, organizationId: row.organizationId, title: row.title, agenda: row.agenda }, userId: null, guestSessionId: row.guestSessionId, speakerId: `guest:${row.guestSessionId}`, displayName: row.displayName };
}

export async function GET(
  request: Request,
  context: { params: Promise<{ meetingId: string }> },
) {
  const parsedParams = paramsSchema.safeParse(await context.params);
  if (!parsedParams.success) return NextResponse.json({ error: "Invalid meeting." }, { status: 400 });
  const actor = await resolveActor(request, parsedParams.data.meetingId);
  if (!actor) return NextResponse.json({ error: "Meeting access is required." }, { status: 401 });

  const sql = getDatabase();
  const segments = await sql<TranscriptRow[]>`
    SELECT
      ts.id,
      COALESCE(ts.speaker_user_id::text, 'guest:' || ts.speaker_guest_session_id::text) AS "speakerUserId",
      COALESCE(u.name, gs.display_name) AS "speakerName",
      ts.text,
      ts.start_time_ms::text AS "startTimeMs",
      ts.end_time_ms::text AS "endTimeMs",
      ts.is_final AS "isFinal",
      ts.sequence_number::text AS "sequenceNumber",
      ts.created_at AS "createdAt"
    FROM transcript_segments ts
    LEFT JOIN users u ON u.id = ts.speaker_user_id
    LEFT JOIN meeting_guest_sessions gs ON gs.id = ts.speaker_guest_session_id
    WHERE ts.meeting_id = ${actor.meeting.id}
      AND ts.organization_id = ${actor.meeting.organizationId}
    ORDER BY ts.start_time_ms, ts.sequence_number
    LIMIT 1000
  `;
  return NextResponse.json({ segments });
}

export async function POST(
  request: Request,
  context: { params: Promise<{ meetingId: string }> },
) {
  const parsedParams = paramsSchema.safeParse(await context.params);
  if (!parsedParams.success) return NextResponse.json({ error: "Invalid meeting." }, { status: 400 });
  const actor = await resolveActor(request, parsedParams.data.meetingId);
  if (!actor) return NextResponse.json({ error: "Meeting access is required." }, { status: 401 });
  const meeting = actor.meeting;

  const sql = getDatabase();
  const consent = actor.userId ? await sql`
    SELECT id FROM meeting_consents
    WHERE meeting_id = ${meeting.id} AND user_id = ${actor.userId}
      AND consent_kind = 'transcription' AND withdrawn_at IS NULL
  ` : [{ id: actor.guestSessionId }];
  if (consent.length === 0) {
    return NextResponse.json({ error: "Consent is required." }, { status: 403 });
  }

  const form = await request.formData();
  const audio = form.get("audio");
  const parsedMetadata = metadataSchema.safeParse({
    clientChunkId: form.get("clientChunkId"),
    startTimeMs: form.get("startTimeMs"),
    endTimeMs: form.get("endTimeMs"),
    language: form.get("language") || "en",
    speechRatio: form.get("speechRatio") || undefined,
    peakRms: form.get("peakRms") || undefined,
  });
  if (!(audio instanceof File) || !parsedMetadata.success) {
    return NextResponse.json({ error: "Invalid transcription chunk." }, { status: 400 });
  }
  if (audio.size === 0 || audio.size > 8 * 1024 * 1024) {
    return NextResponse.json({ error: "Audio chunk must be between 1 byte and 8 MB." }, { status: 413 });
  }

  const { clientChunkId, startTimeMs: capturedStartMs, endTimeMs: capturedEndMs, language, speechRatio, peakRms } = parsedMetadata.data;
  const existing = await sql<TranscriptRow[]>`
    SELECT id, text FROM transcript_segments
    WHERE meeting_id = ${meeting.id}
      AND speaker_user_id IS NOT DISTINCT FROM ${actor.userId}
      AND speaker_guest_session_id IS NOT DISTINCT FROM ${actor.guestSessionId}
      AND client_chunk_id = ${clientChunkId}
  `;
  if (existing[0]) return NextResponse.json({ segment: existing[0], duplicate: true });

  if (speechRatio !== undefined && peakRms !== undefined && !shouldUploadAudio(speechRatio, peakRms)) {
    await recordFailure(meeting.id, actor.userId, actor.guestSessionId, clientChunkId, "silence_rejected", "Audio chunk contained no reliable voice activity.", false);
    return NextResponse.json({ skipped: true, reason: "silence" });
  }

  const [timeline] = await sql<Array<{ actualStartMs: string }>>`
    UPDATE meetings SET actual_start=COALESCE(actual_start,now())
    WHERE id=${meeting.id}
    RETURNING (EXTRACT(EPOCH FROM actual_start)*1000)::bigint::text AS "actualStartMs"`;
  const durationMs = capturedEndMs-capturedStartMs;
  const endTimeMs = Math.max(durationMs, Date.now()-Number(timeline.actualStartMs));
  const startTimeMs = Math.max(0,endTimeMs-durationMs);

  const apiKey = process.env.OPENAI_API_KEY;
  const model = process.env.OPENAI_TRANSCRIPTION_MODEL ?? "gpt-4o-transcribe";
  if (!apiKey) {
    return NextResponse.json(
      { error: "OpenAI transcription is not configured." },
      { status: 503 },
    );
  }

  const openAIForm = new FormData();
  openAIForm.set("file", audio, audio.name || `chunk-${clientChunkId}.webm`);
  openAIForm.set("model", model);
  openAIForm.set("language", language);
  openAIForm.set("response_format", "json");
  openAIForm.append("include[]", "logprobs");

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 45_000);
  try {
    const response = await fetch("https://api.openai.com/v1/audio/transcriptions", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}` },
      body: openAIForm,
      signal: controller.signal,
    });
    const result = (await response.json()) as {
      text?: string;
      language?: string;
      logprobs?: Array<{ token: string; logprob: number }>;
      error?: { code?: string; message?: string };
    };
    const text = result.text?.trim();

    if (!response.ok || !text) {
      const errorCode = result.error?.code ?? `openai_${response.status}`;
      const errorMessage = result.error?.message ?? "Transcription returned no text.";
      await recordFailure(meeting.id, actor.userId, actor.guestSessionId, clientChunkId, errorCode, errorMessage);
      return NextResponse.json({ error: errorMessage }, { status: 502 });
    }

    const recent = await sql<Array<{ text:string }>>`SELECT text FROM transcript_segments WHERE meeting_id=${meeting.id} AND speaker_user_id IS NOT DISTINCT FROM ${actor.userId} AND speaker_guest_session_id IS NOT DISTINCT FROM ${actor.guestSessionId} ORDER BY sequence_number DESC LIMIT 5`;
    const quality = inspectTranscript({text,meetingTitle:meeting.title,meetingAgenda:meeting.agenda ?? undefined,recentTexts:recent.map((item)=>item.text),logprobs:result.logprobs});
    if(!quality.accepted){
      await recordFailure(meeting.id,actor.userId,actor.guestSessionId,clientChunkId,`quality_${quality.reason}`,`Transcript rejected by quality control: ${quality.reason}.`,false);
      return NextResponse.json({skipped:true,reason:quality.reason});
    }

    const segments = await sql<TranscriptRow[]>`
      INSERT INTO transcript_segments (
        meeting_id, organization_id, speaker_user_id, speaker_guest_session_id, client_chunk_id,
        start_time_ms, end_time_ms, text, language, confidence, provider_model
      ) VALUES (
        ${meeting.id}, ${meeting.organizationId}, ${actor.userId}, ${actor.guestSessionId}, ${clientChunkId},
        ${startTimeMs}, ${endTimeMs}, ${text}, ${result.language ?? "en"}, ${quality.confidence}, ${model}
      )
      ON CONFLICT DO NOTHING
      RETURNING id, text, start_time_ms::text AS "startTimeMs",
        end_time_ms::text AS "endTimeMs", is_final AS "isFinal",
        sequence_number::text AS "sequenceNumber", created_at AS "createdAt"
    `;
    await sql`INSERT INTO transcript_audio_chunks(transcript_segment_id,meeting_id,mime_type,audio,size_bytes) VALUES(${segments[0].id},${meeting.id},${audio.type||"audio/webm"},${Buffer.from(await audio.arrayBuffer())},${audio.size}) ON CONFLICT(transcript_segment_id) DO NOTHING`;
    return NextResponse.json({
      segment: {
        ...segments[0],
        speakerUserId: actor.speakerId,
        speakerName: actor.displayName,
      },
    }, { status: 201 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown transcription failure.";
    await recordFailure(meeting.id, actor.userId, actor.guestSessionId, clientChunkId, "request_failed", message);
    return NextResponse.json({ error: "Transcription service is temporarily unavailable." }, { status: 502 });
  } finally {
    clearTimeout(timeout);
  }
}

async function recordFailure(
  meetingId: string,
  userId: string | null,
  guestSessionId: string | null,
  clientChunkId: string,
  errorCode: string,
  errorMessage: string,
  retryable = true,
) {
  const sql = getDatabase();
  await sql`
    INSERT INTO transcription_failures (
      meeting_id, user_id, guest_session_id, client_chunk_id, error_code, error_message, retryable
    ) VALUES (${meetingId}, ${userId}, ${guestSessionId}, ${clientChunkId}, ${errorCode}, ${errorMessage.slice(0, 1000)}, ${retryable})
  `;
}
