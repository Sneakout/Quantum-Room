import assert from "node:assert/strict";
import test from "node:test";
import { inspectTranscript, shouldUploadAudio, textSimilarity, transcriptConfidence } from "../lib/transcript-quality.ts";
import { formatElapsedTime, groupTranscriptForDisplay } from "../lib/transcript-format.ts";

test("rejects silent audio before upload", () => {
  assert.equal(shouldUploadAudio(0.02, 0.008), false);
  assert.equal(shouldUploadAudio(0.2, 0.04), true);
});

test("rejects meeting context and interface echoes", () => {
  assert.equal(inspectTranscript({ text: 'context: ### Internal team meeting titled "2e3r". Agenda: 4r4r4 ###', meetingTitle: "2e3r", meetingAgenda: "4r4r4" }).reason, "context_echo");
  assert.equal(inspectTranscript({ text: "Transcription is listening" }).reason, "interface_artifact");
});

test("rejects near duplicates and low-confidence output", () => {
  assert.ok(textSimilarity("Move the pilot to Monday.", "Move the pilot to Monday") > 0.9);
  assert.equal(inspectTranscript({ text: "Move the pilot to Monday", recentTexts: ["Move the pilot to Monday."] }).reason, "duplicate");
  assert.equal(inspectTranscript({ text: "unclear speech", logprobs: [{ logprob: -2 }, { logprob: -2 }] }).reason, "low_confidence");
  assert.ok((transcriptConfidence([{ logprob: -0.01 }]) ?? 0) > 0.98);
});

test("keeps legitimate short speech", () => {
  assert.equal(inspectTranscript({ text: "Okay", logprobs: [{ logprob: -0.05 }] }).accepted, true);
});

test("formats elapsed meeting time and groups adjacent speech", () => {
  assert.equal(formatElapsedTime(121_000), "2:01");
  assert.equal(formatElapsedTime(3_721_000), "1:02:01");
  const grouped=groupTranscriptForDisplay([
    {id:"1",speakerName:"Nanda",text:"We should move",startTimeMs:"1000",endTimeMs:"5000"},
    {id:"2",speakerName:"Nanda",text:"the pilot to Monday.",startTimeMs:"6000",endTimeMs:"9000"},
    {id:"3",speakerName:"Asha",text:"Agreed.",startTimeMs:"10000",endTimeMs:"12000"},
  ]);
  assert.equal(grouped.length,2);
  assert.equal(grouped[0].text,"We should move the pilot to Monday.");
});
