import assert from "node:assert/strict";
import test from "node:test";
import { defaultApprovalDecision, selectApprovalPolicy, type ApprovalPolicy } from "../lib/agent-approval-policy.ts";
const base: ApprovalPolicy[] = [
  { id:"risk",agentDefinitionId:null,toolId:null,riskLevel:"write",reversibility:null,decision:"require_human",approvalTtlMinutes:60,priority:10 },
  { id:"tool",agentDefinitionId:null,toolId:"tool-1",riskLevel:null,reversibility:null,decision:"deny",approvalTtlMinutes:60,priority:100 },
];
test("the most specific matching policy wins",()=>assert.equal(selectApprovalPolicy(base,{agentDefinitionId:"agent-1",toolId:"tool-1",riskLevel:"write",reversibility:"reversible",toolRequiresApproval:false})?.id,"tool"));
test("broad auto approval cannot bypass an explicit tool approval requirement",()=>assert.equal(selectApprovalPolicy([{id:"draft",agentDefinitionId:null,toolId:null,riskLevel:"draft",reversibility:null,decision:"auto_approve",approvalTtlMinutes:60,priority:1}],{agentDefinitionId:"agent-1",toolId:"tool-1",riskLevel:"draft",reversibility:"not_applicable",toolRequiresApproval:true}),null));
test("write and sensitive actions require a person by default",()=>{assert.equal(defaultApprovalDecision({riskLevel:"write",toolRequiresApproval:false}),"require_human");assert.equal(defaultApprovalDecision({riskLevel:"sensitive",toolRequiresApproval:false}),"require_human")});
test("read tools continue automatically by default",()=>assert.equal(defaultApprovalDecision({riskLevel:"read",toolRequiresApproval:false}),"auto_approve"));
