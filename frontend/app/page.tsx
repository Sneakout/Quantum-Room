import Link from "next/link";
import { getSession } from "@/lib/session";

const capabilities = [
  { number: "01", label: "Meet", title: "A complete meeting room", copy: "Secure video, audio, screen sharing, guest links, chat, captions, recording consent and host controls—without leaving the room.", accent: "lime" },
  { number: "02", label: "Understand", title: "Intelligence while you speak", copy: "Quantum Room detects decisions, actions, questions, risks and unresolved topics as the conversation develops.", accent: "green" },
  { number: "03", label: "Prove", title: "Every outcome has evidence", copy: "Jump from a decision or commitment to the speaker, timestamp and exact transcript moment that supports it.", accent: "cream" },
  { number: "04", label: "Confirm", title: "People define the truth", copy: "AI proposes. Authorized participants review, correct and confirm what becomes part of the organization’s record.", accent: "white" },
  { number: "05", label: "Execute", title: "Governed agents follow through", copy: "Agents prepare meetings, close the loop, monitor commitments and create approved work in tools such as Jira and Linear.", accent: "dark" },
  { number: "06", label: "Remember", title: "Institutional memory that answers why", copy: "Search meetings, decisions and actions across time—and receive answers linked only to evidence you are allowed to access.", accent: "sage" },
];

export default async function HomePage() {
  const session = await getSession();
  return (
    <main className="marketing-shell">
      <nav className="marketing-nav">
        <Link className="brand" href="/"><span className="brand-mark" aria-hidden="true">Q</span><span>Quantum Room</span></Link>
        <div className="marketing-nav-links"><a href="#platform">Platform</a><a href="#agents">Agents</a><a href="#trust">Trust</a></div>
        <div className="marketing-nav-actions">
          {session ? <Link className="nav-signin" href="/home">Open workspace</Link> : <><Link className="nav-signin" href="/signin">Sign in</Link><Link className="nav-start" href="/signup">Start your workspace <span>↗</span></Link></>}
        </div>
      </nav>

      <section className="marketing-hero">
        <div className="marketing-hero-copy">
          <p className="marketing-kicker"><i /> Organizational intelligence, in motion</p>
          <h1>The meeting ends.<br/><em>The work begins.</em></h1>
          <p>Quantum Room turns live conversation into confirmed decisions, accountable action and durable organizational memory—with evidence for every claim.</p>
          <div className="marketing-hero-actions"><Link href={session ? "/home" : "/signup"}>{session ? "Enter your workspace" : "Build your organization’s memory"} <span>→</span></Link><a href="#platform">Explore the platform</a></div>
          <div className="hero-proof"><span>Live meetings</span><span>Human confirmation</span><span>Governed execution</span></div>
        </div>
        <div className="intelligence-scene" aria-label="Quantum Room live intelligence preview">
          <header><span><i /> Product council</span><time>38:14</time></header>
          <div className="speaker-core"><i/><i/><i/><div><strong>AM</strong><span>Asha is speaking</span></div></div>
          <article className="forming-card"><span>✦</span><div><small>Decision forming</small><strong>Move the customer pilot to Monday.</strong><p>2 supporting transcript moments</p></div><b>Confirm</b></article>
          <article className="action-float"><small>Action detected</small><strong>Ravi owns the revised launch plan</strong><span>Due Friday</span></article>
          <footer><span>Transcript linked</span><span>Authority checked</span><span>Nothing saved until confirmed</span></footer>
        </div>
      </section>

      <section className="marketing-principle"><p>Most meeting tools help people talk.</p><h2>Quantum Room helps organizations <em>understand, remember and act.</em></h2></section>

      <section className="capability-section" id="platform">
        <header><div><span>One continuous system</span><h2>From conversation<br/>to organizational truth.</h2></div><p>Every capability strengthens the next. Meetings create evidence. People confirm meaning. Agents act within authority. Memory preserves the result.</p></header>
        <div className="capability-grid">{capabilities.map((item)=><article className={`capability-card ${item.accent}`} key={item.number}><div><span>{item.number}</span><small>{item.label}</small></div><h3>{item.title}</h3><p>{item.copy}</p><b aria-hidden="true">↗</b></article>)}</div>
      </section>

      <section className="evidence-story">
        <div className="evidence-copy"><span>Evidence, not summaries</span><h2>Know exactly<br/>why it became true.</h2><p>A decision is more useful when everyone can see who said what, when it was confirmed, and whether the right people had authority.</p><ul><li><i>01</i>Speaker-attributed transcript</li><li><i>02</i>Timestamped supporting evidence</li><li><i>03</i>Human-reviewed outcomes</li><li><i>04</i>Complete change history</li></ul></div>
        <div className="evidence-ledger"><header><span>Decision record</span><b>Confirmed</b></header><h3>Move the customer pilot to Monday.</h3><p>Confirmed by Asha Mehta · Product council</p><blockquote>“The two integration risks are resolved. Monday gives customer success enough time to prepare.”</blockquote><div><span><strong>09:42</strong>Exact moment</span><span><strong>3</strong>Supporting sources</span><span><strong>Valid</strong>Authority</span></div><footer>Open meeting evidence <span>→</span></footer></div>
      </section>

      <section className="agent-story" id="agents">
        <header><span>Governed AI execution</span><h2>Agents that understand<br/><em>who is allowed to act.</em></h2><p>Quantum Room agents do more than hear a task. They inspect the decision, evidence, owner, organizational authority and approval policy before taking action.</p></header>
        <div className="agent-flow"><article><b>1</b><span>Meeting evidence</span><p>What was actually said?</p></article><i>→</i><article><b>2</b><span>Authority check</span><p>Who could decide?</p></article><i>→</i><article><b>3</b><span>Human approval</span><p>Is execution permitted?</p></article><i>→</i><article className="active"><b>4</b><span>Audited action</span><p>Execute and record.</p></article></div>
      </section>

      <section className="memory-story"><div><span>Organizational memory</span><h2>Ask the company.<br/>Get the evidence.</h2></div><div className="memory-question"><small>Ask Quantum Room</small><strong>Why did we delay the customer pilot?</strong><p>The pilot moved to Monday after the integration risks were resolved, allowing Customer Success additional preparation time.</p><footer><span>3 authorized sources</span><b>View evidence →</b></footer></div></section>

      <section className="trust-section" id="trust"><header><span>Enterprise trust</span><h2>Built for the organization<br/>you already have.</h2></header><div><article><strong>Identity & hierarchy</strong><p>Sync Microsoft Entra, Google Workspace, SCIM and HR systems. Preserve managers, teams, custom structures and history.</p></article><article><strong>Privacy by design</strong><p>Tenant isolation, least-privilege access, explicit consent, retention controls and no email-content ingestion.</p></article><article><strong>Governance & audit</strong><p>Role-based access, approvals, evidence trails, policy versions and a complete record of every agent action.</p></article><article><strong>Connected workflows</strong><p>Bring confirmed work to calendars, Slack, Teams, Jira, Linear, Asana, Notion, GitHub and more.</p></article></div></section>

      <section className="marketing-cta"><span>Nothing becomes memory until a person confirms it.</span><h2>Give every conversation<br/>a life after the room.</h2><Link href={session ? "/home" : "/signup"}>{session ? "Open Quantum Room" : "Start your workspace"} <b>→</b></Link></section>
      <footer className="marketing-footer"><Link className="brand" href="/"><span className="brand-mark">Q</span><span>Quantum Room</span></Link><p>Organizational intelligence for decisions that endure.</p><div><Link href="/signin">Sign in</Link><a href="#platform">Platform</a><a href="#trust">Security</a></div><small>© 2026 Quantum Room</small></footer>
    </main>
  );
}
