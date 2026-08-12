export type DisplayTranscriptSegment = {
  id?: string;
  segmentId?: string;
  speakerName: string;
  text: string;
  startTimeMs: string;
  endTimeMs?: string;
};

export function formatElapsedTime(value: string | number) {
  const totalSeconds = Math.max(0, Math.floor(Number(value) / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`
    : `${minutes}:${String(seconds).padStart(2, "0")}`;
}

export function groupTranscriptForDisplay<T extends DisplayTranscriptSegment>(segments: T[]) {
  const grouped: Array<T & { sourceIds: string[] }> = [];
  for (const segment of segments) {
    const prior = grouped[grouped.length - 1];
    const priorEnd = Number(prior?.endTimeMs ?? prior?.startTimeMs ?? 0);
    const close = Number(segment.startTimeMs) - priorEnd <= 12_000;
    if (prior && prior.speakerName === segment.speakerName && close) {
      prior.text = `${prior.text.trim()} ${segment.text.trim()}`;
      prior.endTimeMs = segment.endTimeMs ?? prior.endTimeMs;
      prior.sourceIds.push(segment.id ?? segment.segmentId ?? "");
    } else {
      grouped.push({ ...segment, sourceIds: [segment.id ?? segment.segmentId ?? ""] });
    }
  }
  return grouped;
}
