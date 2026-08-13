export type PilotAgentMode = "draft_only" | "approval_required" | "policy_managed";

export function pilotAgentDecision(input: {
  status: "setup" | "active" | "paused" | "completed";
  mode: PilotAgentMode;
  riskLevel: "read" | "draft" | "write" | "sensitive";
}) {
  if (input.status === "paused") return input.riskLevel === "read" ? "allow" : "deny";
  if (input.status !== "active") return "policy";
  if (input.mode === "draft_only" && ["write", "sensitive"].includes(input.riskLevel)) return "deny";
  if (input.mode === "approval_required" && ["write", "sensitive"].includes(input.riskLevel)) return "require_human";
  return "policy";
}

export function pilotLaunchReady(items: Array<{ completed: boolean }>, settings: {
  supportContact: string;
  incidentContact: string;
}) {
  return items.length >= 10 && items.every(item => item.completed) &&
    Boolean(settings.supportContact.trim()) && Boolean(settings.incidentContact.trim());
}
