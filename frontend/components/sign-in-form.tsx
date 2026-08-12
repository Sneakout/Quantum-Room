"use client";

import { FormEvent, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

export function SignInForm({ mode: fixedMode }: { mode?: "login" | "register" }) {
  const router = useRouter();
  const [mode, setMode] = useState<"login" | "register">(fixedMode ?? "register");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [organization, setOrganization] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLoading(true);
    setError("");

    const form = new FormData(event.currentTarget);
    const response = await fetch("/api/session", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        mode,
        displayName: form.get("displayName"),
        organizationName: form.get("organizationName"),
        email: form.get("email"),
        password: form.get("password"),
      }),
    });
    const result = (await response.json()) as { error?: string };
    setLoading(false);

    if (!response.ok) {
      setError(result.error ?? "Could not continue.");
      return;
    }

    router.push("/home");
    router.refresh();
  }

  return (
    <div className="auth-card">
      {!fixedMode ? <div className="auth-tabs">
        <button
          className={mode === "register" ? "active" : ""}
          onClick={() => setMode("register")}
          type="button"
        >
          Create workspace
        </button>
        <button
          className={mode === "login" ? "active" : ""}
          onClick={() => setMode("login")}
          type="button"
        >
          Sign in
        </button>
      </div> : null}
      <form className="sign-in-form" onSubmit={submit}>
        {mode === "register" ? (
          <div className="auth-field-row">
            <label>
              Your name
              <input name="displayName" minLength={2} maxLength={80} placeholder="Asha Mehta" required />
            </label>
            <label>
              Organization
              <input name="organizationName" minLength={2} maxLength={120} placeholder="Acme" required />
            </label>
          </div>
        ) : null}
        <label>
          Work email
          <input name="email" type="email" autoComplete="email" placeholder="you@company.com" required />
        </label>
        <label>
          Password
          <input
            name="password"
            type="password"
            autoComplete={mode === "register" ? "new-password" : "current-password"}
            minLength={10}
            maxLength={128}
            placeholder="At least 10 characters"
            required
          />
        </label>
        <button className="auth-submit" disabled={loading} type="submit">
          {loading
            ? "Please wait…"
            : mode === "register"
              ? "Create workspace"
              : "Sign in"}
        </button>
        {error ? <p className="form-error">{error}</p> : null}
        <p className="form-note">
          Your session is stored securely. Meeting access is restricted to your
          organization and invited participants.
        </p>
      </form>
      {mode === "login" ? (
        <div className="enterprise-signin">
          <span>or use company sign-in</span>
          <div><Link href="/api/auth/sso/google">Google</Link><Link href="/api/auth/sso/microsoft">Microsoft</Link></div>
          <label>Company workspace<input value={organization} onChange={(event)=>setOrganization(event.target.value)} placeholder="your-workspace" /></label>
          <Link className={organization?"saml-link":"saml-link disabled"} href={organization?`/api/auth/sso/saml?organization=${encodeURIComponent(organization)}`:"#"}>Continue with SAML SSO</Link>
        </div>
      ) : null}
    </div>
  );
}
