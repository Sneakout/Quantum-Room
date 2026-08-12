"use client";

import { useRouter } from "next/navigation";

export function SignOutButton() {
  const router = useRouter();

  async function signOut() {
    await fetch("/api/session", { method: "DELETE" });
    router.push("/");
    router.refresh();
  }

  return (
    <button className="quiet-button" onClick={signOut} title="Sign out" type="button">
      <span className="signout-label">Sign out</span>
      <span className="signout-icon" aria-hidden="true">↪</span>
    </button>
  );
}
