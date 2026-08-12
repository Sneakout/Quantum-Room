"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useLocalParticipant } from "@livekit/components-react";
import { Track } from "livekit-client";
import { formatElapsedTime, groupTranscriptForDisplay } from "@/lib/transcript-format";
import { shouldUploadAudio } from "@/lib/transcript-quality";
import { mergeOrderedSegments, retryableStatus, withRetry } from "@/lib/meeting-reliability";

export type TranscriptSegment = {
  id: string;
  speakerUserId: string;
  speakerName: string;
  text: string;
  startTimeMs: string;
  endTimeMs: string;
  isFinal: boolean;
  sequenceNumber: string;
};

type Status = "waiting" | "listening" | "processing" | "degraded";

export function LiveTranscript({ meetingId, display = true, language = "en", onSegments, requestHeaders }: { meetingId: string; display?: boolean; language?: string; onSegments?: (segments: TranscriptSegment[]) => void; requestHeaders?: Record<string, string> }) {
  const { localParticipant } = useLocalParticipant();
  const [segments, setSegments] = useState<TranscriptSegment[]>([]);
  const [status, setStatus] = useState<Status>("waiting");
  const [message, setMessage] = useState("Waiting for microphone audio…");
  const activeRef = useRef(true);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const loadTranscript = useCallback(async () => {
    const response = await fetch(`/api/meetings/${meetingId}/transcript`, {
      cache: "no-store",
      headers: requestHeaders,
    });
    if (!response.ok) return;
    const result = (await response.json()) as { segments: TranscriptSegment[] };
    setSegments(result.segments);
    onSegments?.(result.segments);
  }, [meetingId, onSegments, requestHeaders]);

  useEffect(() => {
    const initial = setTimeout(() => {
      loadTranscript().catch(() => undefined);
    }, 0);
    const interval = setInterval(() => {
      loadTranscript().catch(() => undefined);
    }, 2500);
    return () => {
      clearTimeout(initial);
      clearInterval(interval);
    };
  }, [loadTranscript]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight });
  }, [segments]);

  useEffect(() => {
    activeRef.current = true;
    let attempts = 0;

    function beginChunk() {
      if (!activeRef.current) return;
      const publication = localParticipant.getTrackPublication(Track.Source.Microphone);
      const mediaTrack = publication?.track?.mediaStreamTrack;
      if (!mediaTrack || mediaTrack.readyState !== "live") {
        attempts += 1;
        setStatus("waiting");
        setMessage("Waiting for microphone audio…");
        timerRef.current = setTimeout(beginChunk, Math.min(500 + attempts * 250, 2500));
        return;
      }

      attempts = 0;
      const mimeType = selectMimeType();
      const stream = new MediaStream([mediaTrack]);
      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);
      const chunks: BlobPart[] = [];
      const startedAt = Date.now();
      let totalFrames = 0;
      let speechFrames = 0;
      let peakRms = 0;
      let chunkActive = true;
      let audioContext: AudioContext | null = null;
      let source: MediaStreamAudioSourceNode | null = null;
      let meter: ReturnType<typeof setInterval> | null = null;
      try {
        audioContext = new AudioContext();
        source = audioContext.createMediaStreamSource(stream);
        const analyser = audioContext.createAnalyser();
        analyser.fftSize = 2048;
        source.connect(analyser);
        const samples = new Float32Array(analyser.fftSize);
        const startMeter = () => {
          if (!activeRef.current || !chunkActive || meter) return;
          meter = setInterval(() => {
            analyser.getFloatTimeDomainData(samples);
            const rms = Math.sqrt(samples.reduce((sum, sample) => sum + sample * sample, 0) / samples.length);
            totalFrames += 1;
            peakRms = Math.max(peakRms, rms);
            if (rms >= 0.015) speechFrames += 1;
          }, 100);
        };
        if (audioContext.state === "running") startMeter();
        else void audioContext.resume().then(startMeter).catch(() => undefined);
      } catch {
        // Server-side quality checks remain active when browser audio metering is unavailable.
      }

      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) chunks.push(event.data);
      };
      recorder.onerror = () => {
        setStatus("degraded");
        setMessage("Microphone transcription capture failed. Retrying…");
      };
      recorder.onstop = () => {
        const endedAt = Date.now();
        chunkActive = false;
        if (meter) clearInterval(meter);
        source?.disconnect();
        void audioContext?.close();
        recorderRef.current = null;
        if (activeRef.current) beginChunk();
        const blob = new Blob(chunks, { type: recorder.mimeType || "audio/webm" });
        const speechRatio = totalFrames ? speechFrames / totalFrames : -1;
        if (blob.size > 0 && (speechRatio < 0 || shouldUploadAudio(speechRatio, peakRms))) {
          uploadChunk(blob, startedAt, endedAt, speechRatio, peakRms).catch(() => {
            if (!activeRef.current) return;
            setStatus("degraded");
            setMessage("Transcription is temporarily delayed. The next audio segment will retry automatically.");
          });
        } else if (activeRef.current) {
          setStatus("listening");
          setMessage("Live transcription is listening");
        }
      };

      recorderRef.current = recorder;
      recorder.start();
      setStatus("listening");
      setMessage("Live transcription is listening");
      timerRef.current = setTimeout(() => {
        if (recorder.state === "recording") recorder.stop();
      }, 7000);
    }

    async function uploadChunk(blob: Blob, startTimeMs: number, endTimeMs: number, speechRatio: number, peakRms: number) {
      setStatus("processing");
      setMessage("Transcribing the latest speech…");
      const clientChunkId = crypto.randomUUID();
      const form = new FormData();
      const extension = blob.type.includes("mp4") ? "mp4" : "webm";
      form.set("audio", blob, `chunk-${clientChunkId}.${extension}`);
      form.set("clientChunkId", clientChunkId);
      form.set("startTimeMs", String(startTimeMs));
      form.set("endTimeMs", String(endTimeMs));
      if (speechRatio >= 0) form.set("speechRatio", String(speechRatio));
      form.set("peakRms", String(peakRms));
      form.set("language", language);

      const response = await withRetry(async()=>{
        const result=await fetch(`/api/meetings/${meetingId}/transcript`, { method:"POST",headers:requestHeaders,body:form });
        if(retryableStatus(result.status))throw Object.assign(new Error("retryable_transcription_failure"),{response:result});
        return result;
      },{attempts:4,shouldRetry:error=>error instanceof TypeError||(error instanceof Error&&error.message==="retryable_transcription_failure")});
      const result = (await response.json()) as {
        segment?: TranscriptSegment;
        error?: string;
      };
      if (!response.ok) {
        setStatus("degraded");
        setMessage(result.error ?? "Transcription is temporarily delayed.");
        return;
      }
      if (result.segment) {
        setSegments((current) => { const next=mergeSegments(current,result.segment!);onSegments?.(next);return next; });
      }
      setStatus("listening");
      setMessage("Live transcription is listening");
    }

    beginChunk();
    return () => {
      activeRef.current = false;
      if (timerRef.current) clearTimeout(timerRef.current);
      if (recorderRef.current?.state === "recording") recorderRef.current.stop();
    };
  }, [language, localParticipant, meetingId, onSegments, requestHeaders]);

  if (!display) return null;

  return (
    <>
      <section className={`transcription-health ${status}`}>
        <span className="listening-orb">✦</span>
        <div><strong>{message}</strong><p>Speaker identity comes from the authorized participant session.</p></div>
        <span className="audio-bars"><i /><i /><i /><i /></span>
      </section>
      <section className="live-transcript-real">
        <div className="panel-section-title">
          <span>Live transcript</span>
          <b>{segments.length}</b>
        </div>
        <div className="transcript-segment-list" ref={scrollRef}>
          {segments.length === 0 ? (
            <div className="transcript-empty">
              <p>Confirmed speech will appear here in short, speaker-attributed segments.</p>
            </div>
          ) : groupTranscriptForDisplay(segments).map((segment) => (
            <article key={segment.id}>
              <div className="speaker-avatar blue">{initials(segment.speakerName)}</div>
              <div>
                <strong>{segment.speakerName}<time>{formatElapsedTime(segment.startTimeMs)}</time></strong>
                <p>{segment.text}</p>
              </div>
            </article>
          ))}
        </div>
      </section>
    </>
  );
}

function selectMimeType(): string | undefined {
  const types = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"];
  return types.find((type) => MediaRecorder.isTypeSupported(type));
}

function mergeSegments(current: TranscriptSegment[], incoming: TranscriptSegment) {
  return mergeOrderedSegments(current,incoming);
}

function initials(name: string) {
  return name.split(/\s+/).map((part) => part[0]).join("").slice(0, 2).toUpperCase();
}
