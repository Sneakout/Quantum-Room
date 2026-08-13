import assert from "node:assert/strict";
import test from "node:test";
import { pilotAgentDecision, pilotLaunchReady } from "../lib/pilot-safety.ts";

test("paused pilots block every state-changing agent action", () => {
  assert.equal(pilotAgentDecision({ status:"paused", mode:"policy_managed", riskLevel:"write" }), "deny");
  assert.equal(pilotAgentDecision({ status:"paused", mode:"policy_managed", riskLevel:"read" }), "allow");
});

test("active pilot approval mode cannot auto-approve writes", () => {
  assert.equal(pilotAgentDecision({ status:"active", mode:"approval_required", riskLevel:"write" }), "require_human");
  assert.equal(pilotAgentDecision({ status:"active", mode:"approval_required", riskLevel:"draft" }), "policy");
});

test("launch requires every checklist item and both human contacts", () => {
  const items=Array.from({length:10},()=>({completed:true}));
  assert.equal(pilotLaunchReady(items,{supportContact:"support@company.test",incidentContact:"security@company.test"}),true);
  assert.equal(pilotLaunchReady(items,{supportContact:"",incidentContact:"security@company.test"}),false);
  assert.equal(pilotLaunchReady(items.map((x,i)=>i?x:{completed:false}),{supportContact:"a",incidentContact:"b"}),false);
});
