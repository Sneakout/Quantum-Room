export type TranscriptQualityInput = {
  text: string;
  meetingTitle?: string;
  meetingAgenda?: string;
  recentTexts?: string[];
  logprobs?: Array<{ logprob: number }>;
};

const INTERFACE_ARTIFACTS = [
  "transcription is listening",
  "live transcription is listening",
  "waiting for microphone audio",
  "transcribing the latest speech",
];

export function normalizeTranscriptText(value: string) {
  return value
    .toLowerCase()
    .replace(/context\s*:/g, "")
    .replace(/#+/g, " ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .replace(/\s+/g, " ");
}

export function transcriptConfidence(logprobs?: Array<{ logprob: number }>) {
  if (!logprobs?.length) return null;
  const average = logprobs.reduce((sum, item) => sum + item.logprob, 0) / logprobs.length;
  return Math.max(0, Math.min(1, Math.exp(average)));
}

export function textSimilarity(left: string, right: string) {
  const a = new Set(normalizeTranscriptText(left).split(" ").filter(Boolean));
  const b = new Set(normalizeTranscriptText(right).split(" ").filter(Boolean));
  if (!a.size || !b.size) return 0;
  let intersection = 0;
  for (const token of a) if (b.has(token)) intersection += 1;
  return intersection / Math.max(a.size, b.size);
}

export function inspectTranscript(input: TranscriptQualityInput): {
  accepted: boolean;
  reason?: "empty" | "interface_artifact" | "context_echo" | "duplicate" | "low_confidence";
  confidence: number | null;
} {
  const normalized = normalizeTranscriptText(input.text);
  const confidence = transcriptConfidence(input.logprobs);
  if (!normalized) return { accepted: false, reason: "empty", confidence };
  if (INTERFACE_ARTIFACTS.some((item) => textSimilarity(normalized, item) >= 0.8)) {
    return { accepted: false, reason: "interface_artifact", confidence };
  }

  const title = normalizeTranscriptText(input.meetingTitle ?? "");
  const agenda = normalizeTranscriptText(input.meetingAgenda ?? "");
  const context = normalizeTranscriptText(`internal team meeting titled ${title} agenda ${agenda}`);
  const looksLikeContext =
    normalized.startsWith("internal team meeting titled") ||
    normalized.startsWith("context internal team meeting") ||
    (context.length > 12 && textSimilarity(normalized, context) >= 0.72) ||
    (title.length > 1 && normalized === title) ||
    (agenda.length > 2 && normalized === agenda);
  if (looksLikeContext) return { accepted: false, reason: "context_echo", confidence };

  if ((input.recentTexts ?? []).some((text) => textSimilarity(normalized, text) >= 0.92)) {
    return { accepted: false, reason: "duplicate", confidence };
  }
  if (confidence !== null && confidence < 0.35) {
    return { accepted: false, reason: "low_confidence", confidence };
  }
  return { accepted: true, confidence };
}

export function shouldUploadAudio(speechRatio: number, peakRms: number) {
  return speechRatio >= 0.08 && peakRms >= 0.015;
}
