import Link from "next/link";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { listDashboardOutcomes, listMeetings } from "@/lib/meetings";
import { getSession } from "@/lib/session";

export default async function HomePage() {
  const session = await getSession();

  if (!session) {
    redirect("/");
  }

  const firstName = session.displayName.split(/\s+/)[0];
  const meetings = await listMeetings(session);
  const { actions, decisions } = await listDashboardOutcomes(session);
  const nextMeeting = meetings.find((meeting) =>
    meeting.status === "scheduled" || meeting.status === "live"
  );
  const recentMeeting = meetings.filter(meeting=>!["scheduled","live"].includes(meeting.status)).at(-1);
  const now = new Date();
  const hour = now.getHours();
  const greeting = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";

  return (
    <AppShell displayName={session.displayName} role={session.role} organizationName={session.organizationName}>
      <div className="today-v2">
      <header className="dashboard-header">
        <div>
          <p className="dashboard-date">{now.toLocaleDateString("en", { weekday: "long", day: "numeric", month: "long" })}</p>
          <h1>{greeting}, <em>{firstName}.</em></h1>
          <p>{actions.length ? `${actions.length} confirmed ${actions.length === 1 ? "commitment needs" : "commitments need"} your attention.` : "Nothing urgent. Your team’s confirmed work is clear."}</p>
        </div>
        <div className="dashboard-actions">
          <Link className="new-meeting-button" href="/meetings/new">
            <span>+</span>
            New meeting
          </Link>
        </div>
      </header>

      <section className="today-briefing"><div className="briefing-mark">✦</div><div><span>Today’s briefing</span><strong>{nextMeeting ? `${nextMeeting.title} is your next room.` : actions.length ? `${actions.length} commitments remain open.` : "Your organization is clear to move."}</strong><p>{nextMeeting ? `Starts ${nextMeeting.scheduledStart.toLocaleString([], { dateStyle:"medium", timeStyle:"short" })}. Enter with the agenda, prior commitments and relevant memory already prepared.` : "Schedule a focused conversation or explore what your team has already confirmed."}</p></div><Link href={nextMeeting ? `/meetings/${nextMeeting.id}` : "/meetings/new"}>{nextMeeting ? "Prepare for meeting" : "Create a meeting"}<span>→</span></Link></section>

      <div className="dashboard-grid">
        <section className="dashboard-card next-meeting-card">
          <div className="card-heading">
            <div>
              <span className="section-kicker">Next meeting</span>
              <h2>{nextMeeting?.title ?? "Make the next conversation count."}</h2>
            </div>
            <span className="starts-soon">{nextMeeting?.status.replace("_", " ") ?? "Room available"}</span>
          </div>

          <div className="meeting-time">
            <div className="calendar-tile">
              <span>{nextMeeting ? nextMeeting.scheduledStart.toLocaleString("en", { month: "short" }).toUpperCase() : "—"}</span>
              <strong>{nextMeeting?.scheduledStart.getDate() ?? "—"}</strong>
            </div>
            <div>
              <strong>{nextMeeting ? nextMeeting.scheduledStart.toLocaleString([], { dateStyle: "medium", timeStyle: "short" }) : "No upcoming meeting"}</strong>
              <span>{nextMeeting ? `${nextMeeting.participantCount} participants · ${nextMeeting.durationMinutes} minutes` : "Invite your team or share a guest link"}</span>
            </div>
          </div>

          <div className="meeting-context">
            <strong>Purpose</strong>
            <p>{nextMeeting?.agenda || nextMeeting?.description || "Start with a purpose. Quantum Room will preserve the transcript, surface decisions and carry confirmed work forward."}</p>
          </div>

          <div className="meeting-card-footer">
            <div className="avatar-stack" aria-label="Meeting participants">
              {nextMeeting ? <><span>{firstName.slice(0,2).toUpperCase()}</span><span>+{Math.max(0,nextMeeting.participantCount-1)}</span></> : <><span>Q</span><span>+</span></>}
            </div>
            <Link href={nextMeeting ? `/meetings/${nextMeeting.id}` : "/meetings/new"}>
              {nextMeeting ? "Open meeting" : "Schedule a room"} <span>→</span>
            </Link>
          </div>
        </section>

        <section className="dashboard-card pulse-card">
          <div className="card-heading compact">
            <div>
              <span className="section-kicker">Room memory</span>
              <h2>Organizational signal</h2>
            </div>
            <span className="memory-orbit">◎</span>
          </div>
          <div className="pulse-chart">
            <div className="pulse-score">
              <strong>{decisions.length + actions.length}</strong>
              <span>confirmed outcomes</span>
            </div>
            <div className="memory-rings"><i/><i/><i/></div>
          </div>
          <div className="pulse-metrics">
            <div><span>Decisions confirmed</span><strong>{decisions.length}</strong></div>
            <div><span>Open commitments</span><strong>{actions.length}</strong></div>
            <div><span>Meetings remembered</span><strong>{meetings.filter((meeting) => ["confirmed","processing","review_required","archived"].includes(meeting.status)).length}</strong></div>
          </div>
        </section>

        <section className="dashboard-card actions-card" id="actions">
          <div className="card-heading compact">
            <div>
              <span className="section-kicker">Your work</span>
              <h2>Open actions</h2>
            </div>
            <span className="card-count">{actions.length}</span>
          </div>
          <div className="action-list">
            {actions.map((action) => (
              <article key={action.id}>
                <button aria-label={`Complete ${action.title}`} type="button" />
                <div>
                  <strong>{action.title}</strong>
                  <span>From {action.meetingTitle}</span>
                </div>
                <time>{action.dueDate ? new Date(`${action.dueDate}T00:00:00`).toLocaleDateString([], { month: "short", day: "numeric" }) : "No date"}</time>
              </article>
            ))}
            {!actions.length ? <div className="today-empty"><span>✓</span><div><strong>No open commitments</strong><p>When your team confirms an action, it will stay here until completed or changed.</p></div><Link href="/actions">View action workspace →</Link></div> : null}
          </div>
        </section>

        <section className="dashboard-card decisions-card" id="decisions">
          <div className="card-heading compact">
            <div>
              <span className="section-kicker">Institutional memory</span>
              <h2>Recent decisions</h2>
            </div>
            <span className="card-count">{decisions.length}</span>
          </div>
          <div className="decision-list">
            {decisions.map((item) => (
              <article key={item.id}>
                <span className="decision-mark">◇</span>
                <div>
                  <strong>{item.title}</strong>
                  <span>{item.meetingTitle}</span>
                </div>
                <span className="evidence-count">{item.evidenceCount} sources</span>
              </article>
            ))}
            {!decisions.length ? <div className="today-empty memory"><span>◇</span><div><strong>Your decision memory starts here</strong><p>{recentMeeting ? `Review ${recentMeeting.title} and confirm what should endure.` : "Confirmed decisions remain searchable with their original evidence."}</p></div><Link href={recentMeeting?`/meetings/${recentMeeting.id}`:"/memory"}>{recentMeeting?"Review meeting":"Explore memory"} →</Link></div> : null}
          </div>
        </section>
      </div>
      </div>
    </AppShell>
  );
}
