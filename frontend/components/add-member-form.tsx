"use client";

import { FormEvent, useState } from "react";
import { useRouter } from "next/navigation";

export function AddMemberForm() {
  const router = useRouter();
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setSuccess("");
    const form = new FormData(event.currentTarget);
    const response = await fetch("/api/organization/members", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(Object.fromEntries(form)),
    });
    const result = (await response.json()) as { error?: string };
    if (!response.ok) {
      setError(result.error ?? "Could not add the member.");
      return;
    }
    event.currentTarget.reset();
    setSuccess("Member added. Share the temporary password securely.");
    router.refresh();
  }

  return (
    <form className="meeting-form member-form" onSubmit={submit}>
      <div className="meeting-form-row">
        <label>Name<input name="name" minLength={2} required /></label>
        <label>Work email<input name="email" type="email" required /></label>
      </div>
      <div className="meeting-form-row">
        <label>
          Temporary password
          <input name="temporaryPassword" type="password" minLength={10} required />
        </label>
        <label>
          Role
          <select name="role" defaultValue="participant">
            <option value="participant">Participant</option>
            <option value="host">Host</option>
          </select>
        </label>
      </div>
      {error ? <p className="form-error">{error}</p> : null}
      {success ? <p className="form-success">{success}</p> : null}
      <button className="new-meeting-button form-submit" type="submit">Add member</button>
    </form>
  );
}
