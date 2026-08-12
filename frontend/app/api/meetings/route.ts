import { NextResponse } from "next/server";
import { z } from "zod";
import { getDatabase } from "@/lib/db";
import { listMeetings } from "@/lib/meetings";
import { getSession } from "@/lib/session";
import { enqueueOrganizationEvent } from "@/lib/integrations";
import { deriveMeetingPasscode, generateMeetingCode, structuredInvitation } from "@/lib/meeting-invitations";

const createMeetingSchema = z.object({
  title: z.string().trim().min(2).max(160),
  description: z.string().trim().max(1000).default(""),
  agenda: z.string().trim().max(4000).default(""),
  scheduledStart: z.coerce.date().refine((date) => date.getTime() > Date.now() - 300000),
  durationMinutes: z.coerce.number().int().min(10).max(240),
  participantEmails: z.array(z.string().trim().toLowerCase().email()).max(20),
  carryActionIds:z.array(z.string().uuid()).max(30).default([]),
});

export async function GET() {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  }
  return NextResponse.json({ meetings: await listMeetings(session) });
}

export async function POST(request: Request) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  }

  const parsed = createMeetingSchema.safeParse(await request.json());
  if (!parsed.success) {
    return NextResponse.json({ error: "Check the meeting details." }, { status: 400 });
  }

  const sql = getDatabase();
  const uniqueEmails = [...new Set(parsed.data.participantEmails)].filter(
    (email) => email !== session.email,
  );

  const invitedUsers = uniqueEmails.length
    ? await sql<{ id: string; email: string }[]>`
        SELECT u.id, u.email
        FROM users u
        JOIN organization_memberships om ON om.user_id = u.id
        WHERE om.organization_id = ${session.organizationId}
          AND u.email IN ${sql(uniqueEmails)}
      `
    : [];

  const foundEmails = new Set(invitedUsers.map((user) => user.email));
  const missingEmails = uniqueEmails.filter((email) => !foundEmails.has(email));
  if (missingEmails.length > 0) {
    return NextResponse.json(
      { error: `Not organization members: ${missingEmails.join(", ")}` },
      { status: 400 },
    );
  }

  const meetingCode = generateMeetingCode();
  const created = await sql.begin(async (transaction) => {
    await transaction`INSERT INTO organization_governance_policies(organization_id) VALUES(${session.organizationId}) ON CONFLICT DO NOTHING`;
    const roomName = `meeting-${crypto.randomUUID()}`;
    const meetings = await transaction<{ id: string }[]>`
      INSERT INTO meetings (
        organization_id, host_id, title, description, agenda,
        scheduled_start, duration_minutes, room_name
      ) VALUES (
        ${session.organizationId}, ${session.userId}, ${parsed.data.title},
        ${parsed.data.description}, ${parsed.data.agenda},
        ${parsed.data.scheduledStart}, ${parsed.data.durationMinutes}, ${roomName}
      ) RETURNING id
    `;
    const id = meetings[0].id;
    const [guestLink] = await transaction<Array<{ publicId: string }>>`INSERT INTO meeting_guest_links(meeting_id,created_by,meeting_code) VALUES(${id},${session.userId},${meetingCode}) RETURNING public_id::text AS "publicId"`;
    await transaction`INSERT INTO meeting_projects(meeting_id,project_id) SELECT ${id},id FROM projects WHERE organization_id=${session.organizationId} AND name='General' ON CONFLICT DO NOTHING`;

    await transaction`
      INSERT INTO meeting_participants (
        meeting_id, user_id, role, invitation_status, invited_by, responded_at
      ) VALUES (${id}, ${session.userId}, 'host', 'accepted', ${session.userId}, now())
    `;

    for (const user of invitedUsers) {
      await transaction`
        INSERT INTO meeting_participants (meeting_id, user_id, invited_by)
        VALUES (${id}, ${user.id}, ${session.userId})
      `;
    }

    await transaction`
      INSERT INTO meeting_audit_events (meeting_id, actor_user_id, event_type, details)
      VALUES (${id}, ${session.userId}, 'meeting.created',
        ${transaction.json({ invitedUserIds: invitedUsers.map((user) => user.id) })})
    `;
    for(const actionId of parsed.data.carryActionIds) await transaction`INSERT INTO action_carry_forwards(outcome_id,source_meeting_id,target_meeting_id,carried_by,note) SELECT id,meeting_id,${id},${session.userId},'Selected during meeting preparation' FROM meeting_outcomes WHERE id=${actionId} AND organization_id=${session.organizationId} AND status='confirmed' ON CONFLICT DO NOTHING`;
    return { meetingId:id, publicId:guestLink.publicId };
  });

  const meetingId=created.meetingId,guestUrl=`${process.env.APP_URL||"http://localhost:3000"}/join/${created.publicId}`,passcode=deriveMeetingPasscode(created.publicId,1);

  const start=parsed.data.scheduledStart,end=new Date(start.getTime()+parsed.data.durationMinutes*60000),recipients=[session.email,...invitedUsers.map(u=>u.email)];
  await enqueueOrganizationEvent(session.organizationId,"meeting.created",`meeting:${meetingId}:created`,{meetingId,title:parsed.data.title,description:parsed.data.description,start:start.toISOString(),end:end.toISOString(),recipients,url:`${process.env.APP_URL||"http://localhost:3000"}/meetings/${meetingId}`,message:`You are invited to ${parsed.data.title}.`});
  await enqueueOrganizationEvent(session.organizationId,"meeting.reminder",`meeting:${meetingId}:reminder:15m`,{meetingId,title:`Starting soon: ${parsed.data.title}`,description:parsed.data.description,start:start.toISOString(),end:end.toISOString(),recipients,url:`${process.env.APP_URL||"http://localhost:3000"}/meetings/${meetingId}`,message:`${parsed.data.title} starts in 15 minutes.`},new Date(Math.max(Date.now(),start.getTime()-15*60_000)));

  return NextResponse.json({ meetingId, invitation:{ title:parsed.data.title,url:guestUrl,meetingCode,passcode,text:structuredInvitation({title:parsed.data.title,scheduledStart:start,url:guestUrl,meetingCode,passcode}) } }, { status: 201 });
}
