import { createHmac, randomInt } from "node:crypto";

export function generateMeetingCode() {
  return String(randomInt(100_000_000, 1_000_000_000));
}

export function deriveMeetingPasscode(publicId: string, version: number) {
  const secret = process.env.MEETING_INVITE_SECRET ?? process.env.SESSION_SECRET;
  if (!secret) throw new Error("MEETING_INVITE_SECRET or SESSION_SECRET must be configured.");
  const digest = createHmac("sha256", secret).update(`${publicId}:${version}`).digest("base64url").toUpperCase();
  return `${digest.slice(0, 4)}-${digest.slice(4, 6)}`;
}

export function formatMeetingCode(code: string) {
  return code.replace(/(\d{3})(\d{3})(\d{3})/, "$1 $2 $3");
}

export function structuredInvitation(input: { title: string; scheduledStart?: Date | string; url: string; meetingCode: string; passcode?: string | null }) {
  const when = input.scheduledStart ? new Date(input.scheduledStart).toLocaleString([], { dateStyle: "full", timeStyle: "short" }) : null;
  return [
    "Quantum Room meeting",
    `Title: ${input.title}`,
    when ? `When: ${when}` : null,
    `Join: ${input.url}`,
    `Meeting ID: ${formatMeetingCode(input.meetingCode)}`,
    input.passcode ? `Passcode: ${input.passcode}` : "Passcode: Not required",
    "",
    "No account is required. The host may need to admit you.",
  ].filter((line) => line !== null).join("\n");
}
