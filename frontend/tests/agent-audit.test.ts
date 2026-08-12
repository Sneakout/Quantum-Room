import assert from "node:assert/strict";import test from "node:test";import {sanitizeAgentData} from "../lib/agent-audit-core.ts";
test("credentials are redacted recursively",()=>assert.deepEqual(sanitizeAgentData({apiKey:"secret",nested:{authorization:"Bearer x",safe:"visible"}}),{apiKey:"[redacted]",nested:{authorization:"[redacted]",safe:"visible"}}));
test("oversized output is bounded",()=>{const result=sanitizeAgentData({text:"x".repeat(5000)}) as {text:string};assert.ok(result.text.length<4100);assert.ok(result.text.endsWith("…"))});
test("very deep data is truncated",()=>{let value:unknown="end";for(let i=0;i<12;i++)value={next:value};assert.match(JSON.stringify(sanitizeAgentData(value)),/truncated/)});
