import "server-only";

import { getDatabase } from "@/lib/db";
import type { AppSession } from "@/lib/session";

export type MeetingSummary = {
  id: string;
  title: string;
  description: string;
  agenda: string;
  scheduledStart: Date;
  durationMinutes: number;
  status: string;
  roomName: string;
  hostId: string;
  participantCount: number;
  participantRole: "host" | "cohost" | "participant";
};

export type DashboardOutcome = { id: string; title: string; meetingTitle: string; dueDate: string | null; evidenceCount: number };

export async function listDashboardOutcomes(session: AppSession) {
  const sql = getDatabase();
  const actions = await sql<DashboardOutcome[]>`SELECT mo.id, mo.title, m.title AS "meetingTitle", mo.due_date::text AS "dueDate", count(moe.transcript_segment_id)::int AS "evidenceCount"
    FROM meeting_outcomes mo JOIN meetings m ON m.id = mo.meeting_id LEFT JOIN meeting_outcome_evidence moe ON moe.outcome_id = mo.id
    WHERE mo.organization_id = ${session.organizationId} AND mo.type = 'action' AND mo.status = 'confirmed'
      AND (mo.owner_user_id = ${session.userId} OR mo.owner_user_id IS NULL)
    GROUP BY mo.id, m.title ORDER BY mo.due_date NULLS LAST, mo.created_at DESC LIMIT 7`;
  const decisions = await sql<DashboardOutcome[]>`SELECT mo.id, mo.title, m.title AS "meetingTitle", NULL::text AS "dueDate", count(moe.transcript_segment_id)::int AS "evidenceCount"
    FROM meeting_outcomes mo JOIN meetings m ON m.id = mo.meeting_id LEFT JOIN meeting_outcome_evidence moe ON moe.outcome_id = mo.id
    WHERE mo.organization_id = ${session.organizationId} AND mo.type = 'decision' AND mo.status = 'confirmed'
    GROUP BY mo.id, m.title ORDER BY mo.confirmed_at DESC NULLS LAST LIMIT 7`;
  return { actions, decisions };
}

export async function listMeetings(session: AppSession): Promise<MeetingSummary[]> {
  const sql = getDatabase();
  return sql<MeetingSummary[]>`
    SELECT
      m.id,
      m.title,
      m.description,
      m.agenda,
      m.scheduled_start AS "scheduledStart",
      m.duration_minutes AS "durationMinutes",
      m.status::text,
      m.room_name AS "roomName",
      m.host_id AS "hostId",
      own.role::text AS "participantRole",
      count(mp.user_id)::int AS "participantCount"
    FROM meetings m
    JOIN meeting_participants own
      ON own.meeting_id = m.id AND own.user_id = ${session.userId}
    LEFT JOIN meeting_participants mp ON mp.meeting_id = m.id
    WHERE m.organization_id = ${session.organizationId}
      AND m.deleted_at IS NULL
      AND own.invitation_status <> 'declined'
    GROUP BY m.id, own.role
    ORDER BY m.scheduled_start ASC
  `;
}

export async function getAuthorizedMeeting(
  meetingId: string,
  session: AppSession,
): Promise<MeetingSummary | null> {
  const sql = getDatabase();
  const rows = await sql<MeetingSummary[]>`
    SELECT
      m.id,
      m.title,
      m.description,
      m.agenda,
      m.scheduled_start AS "scheduledStart",
      m.duration_minutes AS "durationMinutes",
      m.status::text,
      m.room_name AS "roomName",
      m.host_id AS "hostId",
      own.role::text AS "participantRole",
      count(all_participants.user_id)::int AS "participantCount"
    FROM meetings m
    JOIN meeting_participants own
      ON own.meeting_id = m.id AND own.user_id = ${session.userId}
    LEFT JOIN meeting_participants all_participants
      ON all_participants.meeting_id = m.id
    WHERE m.id = ${meetingId}
      AND m.deleted_at IS NULL
      AND m.organization_id = ${session.organizationId}
      AND own.invitation_status <> 'declined'
    GROUP BY m.id, own.role
    LIMIT 1
  `;
  return rows[0] ?? null;
}
