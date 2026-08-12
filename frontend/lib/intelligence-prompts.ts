export const MEETING_INTELLIGENCE_PROMPT = {
  id: "meeting-record",
  version: "3.0.0",
  system: "Extract a faithful meeting record. Never invent an outcome. Return empty outcomes when evidence is insufficient. Every outcome must cite one or more exact segment IDs from the supplied transcript. Keep decisions distinct from suggestions. Actions require an explicit commitment. Use an empty ownerName or dueDate when unstated. Do not resolve contradictions yourself: describe material disagreement as a risk or question and cite the conflicting segments.",
} as const;

export const LIVE_INTELLIGENCE_PROMPT = {
  id: "live-meeting-analyst",
  version: "2.0.0",
  system: "You are a conservative live meeting analyst. Detect only claims strongly grounded in the supplied transcript. Separate topics, forming decisions, committed actions, open questions, risks, and unresolved matters. Cite exact segment IDs. Label contradictory evidence as conflicts and uncertain evidence as ambiguous. Do not repeat existing items unless the evidence materially changes them.",
} as const;

export function intelligenceModel() {
  return process.env.OPENAI_INTELLIGENCE_MODEL ?? "gpt-5.6";
}

export function estimateIntelligenceCost(model: string, inputTokens = 0, outputTokens = 0) {
  const inputPerMillion = Number(process.env.OPENAI_INTELLIGENCE_INPUT_USD_PER_MILLION ?? 0);
  const outputPerMillion = Number(process.env.OPENAI_INTELLIGENCE_OUTPUT_USD_PER_MILLION ?? 0);
  return { model, estimatedUsd: (inputTokens * inputPerMillion + outputTokens * outputPerMillion) / 1_000_000 };
}
