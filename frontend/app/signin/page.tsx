import Link from "next/link";
import { redirect } from "next/navigation";
import { SignInForm } from "@/components/sign-in-form";
import { getSession } from "@/lib/session";

export default async function SignInPage() {
  if (await getSession()) redirect("/home");
  return <main className="auth-page signin-v2">
    <Link className="auth-page-brand brand" href="/"><span className="brand-mark">Q</span><span>Quantum Room</span></Link>
    <section className="auth-page-story">
      <div className="signin-story-copy"><span>Welcome back</span><h1>Return to the work<br/><em>that remembers.</em></h1><p>Your meetings, confirmed decisions and commitments are ready exactly where your team left them.</p></div>
      <div className="signin-memory-card"><header><span>Organizational memory</span><b>Live</b></header><div className="signin-memory-question"><small>Last confirmed decision</small><strong>Move the customer pilot to Monday.</strong><p>3 evidence links · Confirmed by Asha Mehta</p></div><footer><span><i/> Evidence preserved</span><span>Authority verified</span></footer></div>
      <div className="signin-trust-line"><span>Private by design</span><p>Access is limited by your identity, organization and role.</p></div>
    </section>
    <section className="auth-page-panel">
      <header className="signin-panel-top"><Link href="/">← Back to Quantum Room</Link><span><i/> Secure access</span></header>
      <div className="signin-heading"><span>Your workspace</span><h2>Welcome back.</h2><p>Use your work account to continue.</p></div>
      <SignInForm mode="login"/>
      <footer>New to Quantum Room? <Link href="/signup">Create a workspace →</Link></footer>
    </section>
  </main>;
}
