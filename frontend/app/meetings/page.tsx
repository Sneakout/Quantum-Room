import Link from "next/link";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { listMeetings, type MeetingSummary } from "@/lib/meetings";
import { getSession } from "@/lib/session";

export default async function MeetingsPage() {
  const session=await getSession(); if(!session) redirect("/");
  const meetings=await listMeetings(session), now=new Date();
  const live=meetings.filter(m=>m.status==="live");
  const upcoming=meetings.filter(m=>m.status==="scheduled"&&m.scheduledStart>=now);
  const review=meetings.filter(m=>["processing","review_required"].includes(m.status));
  const complete=meetings.filter(m=>["confirmed","archived"].includes(m.status));
  const featured=live[0]||upcoming[0];
  return <AppShell displayName={session.displayName} role={session.role} organizationName={session.organizationName}>
    <div className="meetings-page meetings-v2">
      <header className="workspace-hero"><div><p className="dashboard-date">Conversation workspace</p><h1>Rooms with<br/><em>a life afterward.</em></h1><p>Prepare, meet, review and preserve every authorized conversation in one place.</p></div><div className="workspace-hero-actions"><Link className="new-meeting-button" href="/meetings/new"><span>＋</span> New meeting</Link><small>{meetings.length} rooms in your memory</small></div></header>
      <section className="meeting-command-strip"><div><span>Live now</span><b>{live.length}</b></div><div><span>Upcoming</span><b>{upcoming.length}</b></div><div><span>Needs review</span><b>{review.length}</b></div><div><span>Remembered</span><b>{complete.length}</b></div></section>
      {featured?<section className="featured-room"><div className="featured-room-date"><span>{featured.scheduledStart.toLocaleString("en",{month:"short"})}</span><strong>{featured.scheduledStart.getDate()}</strong></div><div><span>{featured.status==="live"?"Meeting in progress":"Next on your calendar"}</span><h2>{featured.title}</h2><p>{featured.agenda||featured.description||"Open the room to prepare the agenda and meeting context."}</p><small>{featured.scheduledStart.toLocaleString([],{dateStyle:"medium",timeStyle:"short"})} · {featured.durationMinutes} min · {featured.participantCount} people</small></div><Link href={`/meetings/${featured.id}`}>{featured.status==="live"?"Join room":"Open preparation"}<b>→</b></Link></section>:<section className="featured-room empty"><div><span>Next room</span><h2>Your calendar is open.</h2><p>Create a focused meeting and give the conversation a durable record.</p></div><Link href="/meetings/new">Schedule a meeting <b>→</b></Link></section>}
      <MeetingSection title="Upcoming rooms" kicker="Prepare" meetings={upcoming.filter(m=>m.id!==featured?.id)} empty="No other meetings are scheduled." />
      <MeetingSection title="Ready for human review" kicker="Confirm" meetings={review} empty="No meeting records need your review." />
      <MeetingSection title="Meeting memory" kicker="Remember" meetings={complete} empty="Confirmed meeting records will collect here." />
    </div>
  </AppShell>;
}

function MeetingSection({title,kicker,meetings,empty}:{title:string;kicker:string;meetings:MeetingSummary[];empty:string}){
  return <section className="meeting-collection"><header><div><span>{kicker}</span><h2>{title}</h2></div><b>{meetings.length}</b></header><div className="meeting-list">{meetings.map(meeting=><Link href={`/meetings/${meeting.id}`} key={meeting.id}><time><strong>{meeting.scheduledStart.getDate()}</strong><span>{meeting.scheduledStart.toLocaleString("en",{month:"short"})}</span></time><div><strong>{meeting.title}</strong><span>{meeting.scheduledStart.toLocaleTimeString([],{hour:"2-digit",minute:"2-digit"})} · {meeting.durationMinutes} minutes</span></div><span>{meeting.participantCount} people</span><b>{meeting.status.replaceAll("_"," ")}</b><i>→</i></Link>)}{!meetings.length?<div className="meeting-collection-empty"><span>○</span><p>{empty}</p></div>:null}</div></section>
}
