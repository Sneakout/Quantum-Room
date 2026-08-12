import Link from "next/link";
import { redirect } from "next/navigation";
import { SignInForm } from "@/components/sign-in-form";
import { getSession } from "@/lib/session";

export default async function SignUpPage() {
  if (await getSession()) redirect("/home");
  return <main className="auth-page signup signup-v2">
    <Link className="auth-page-brand brand" href="/"><span className="brand-mark">Q</span><span>Quantum Room</span></Link>
    <section className="auth-page-story">
      <div className="signup-story-copy"><span>Start with your team</span><h1>Give every decision<br/><em>a future.</em></h1><p>Create the operating memory for your organization—where meetings become evidence, commitments and governed action.</p></div>
      <div className="signup-signal" aria-label="How Quantum Room works"><article><i>01</i><div><strong>Meet naturally</strong><span>Video, audio and live transcript</span></div></article><article><i>02</i><div><strong>Confirm what matters</strong><span>Decisions, owners and evidence</span></div></article><article><i>03</i><div><strong>Let work move</strong><span>Authority-aware agents follow through</span></div></article></div>
      <div className="signup-trust"><span>Private by design</span><p>No mailbox access · Explicit consent · Human confirmation</p></div>
    </section>
    <section className="auth-page-panel">
      <header className="signup-panel-top"><Link href="/">← Back</Link><span>Workspace setup <b>01</b> / 03</span></header>
      <div className="signup-progress"><i/><i/><i/></div>
      <div className="signup-heading"><span>Create your organization</span><h2>Your workspace<br/>starts here.</h2><p>Use your work details. You can invite your team and connect your company directory next.</p></div>
      <SignInForm mode="register"/>
      <p className="signup-terms">By continuing, you agree to your organization’s use of Quantum Room and its data policies.</p>
      <footer>Already have a workspace? <Link href="/signin">Sign in instead →</Link></footer>
    </section>
  </main>;
}
