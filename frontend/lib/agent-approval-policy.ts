export type RiskLevel = "read" | "draft" | "write" | "sensitive";
export type Reversibility = "reversible" | "irreversible" | "not_applicable";
export type ApprovalDecision = "require_human" | "auto_approve" | "deny";

export type ApprovalPolicy = {
  id: string;
  agentDefinitionId: string | null;
  toolId: string | null;
  riskLevel: RiskLevel | null;
  reversibility: Reversibility | null;
  decision: ApprovalDecision;
  approvalTtlMinutes: number;
  priority: number;
};

export function selectApprovalPolicy(
  policies: ApprovalPolicy[],
  step: {
    agentDefinitionId: string;
    toolId: string;
    riskLevel: RiskLevel;
    reversibility: Reversibility;
    toolRequiresApproval: boolean;
  },
): ApprovalPolicy | null {
  const matches = policies.filter(
    (p) =>
      (!p.agentDefinitionId || p.agentDefinitionId === step.agentDefinitionId) &&
      (!p.toolId || p.toolId === step.toolId) &&
      (!p.riskLevel || p.riskLevel === step.riskLevel) &&
      (!p.reversibility || p.reversibility === step.reversibility) &&
      !(step.toolRequiresApproval && p.decision === "auto_approve" && !p.toolId),
  );
  return matches.sort((a, b) => {
    const specificity = (p: ApprovalPolicy) =>
      Number(Boolean(p.toolId)) * 8 +
      Number(Boolean(p.agentDefinitionId)) * 4 +
      Number(Boolean(p.riskLevel)) * 2 +
      Number(Boolean(p.reversibility));
    return specificity(b) - specificity(a) || a.priority - b.priority;
  })[0] ?? null;
}

export function defaultApprovalDecision(input: {
  riskLevel: RiskLevel;
  toolRequiresApproval: boolean;
}): ApprovalDecision {
  if (input.toolRequiresApproval) return "require_human";
  return ["write", "sensitive"].includes(input.riskLevel)
    ? "require_human"
    : "auto_approve";
}
