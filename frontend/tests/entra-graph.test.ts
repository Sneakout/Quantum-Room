import assert from "node:assert/strict";
import test from "node:test";
import { classifyEntraGroup, extractEntraExtensions, graphCollection, safeGraphUrl } from "../lib/entra-graph.ts";

test("classifies Teams, Microsoft 365 groups, and security groups",()=>{
  assert.equal(classifyEntraGroup({id:"1",resourceProvisioningOptions:["Team"]}),"team");
  assert.equal(classifyEntraGroup({id:"2",groupTypes:["Unified"]}),"microsoft_365_group");
  assert.equal(classifyEntraGroup({id:"3",securityEnabled:true}),"security_group");
});

test("collects Exchange and configured directory extensions",()=>{
  const values=extractEntraExtensions({id:"1",onPremisesExtensionAttributes:{extensionAttribute1:"Executive",extensionAttribute2:null},extension_acme_level:"L6"},["extension_acme_level"]);
  assert.deepEqual(values,{extensionAttribute1:"Executive",extension_acme_level:"L6"});
});

test("follows Graph pages and preserves the final delta link",async()=>{
  const calls:string[]=[];
  const fetcher=async(input: string | URL | Request)=>{const url=String(input);calls.push(url);return new Response(JSON.stringify(calls.length===1?{value:[{id:"1"}],"@odata.nextLink":"https://graph.microsoft.com/v1.0/users/delta?$skiptoken=x"}:{value:[{id:"2"}],"@odata.deltaLink":"https://graph.microsoft.com/v1.0/users/delta?$deltatoken=y"}),{status:200,headers:{"Content-Type":"application/json"}})};
  const result=await graphCollection<{id:string}>("https://graph.microsoft.com/v1.0/users/delta","token",fetcher as typeof fetch);
  assert.deepEqual(result.values,[{id:"1"},{id:"2"}]);
  assert.match(result.deltaLink||"",/deltatoken=y/);
  assert.equal(calls.length,2);
});

test("rejects non-Microsoft continuation URLs",()=>{
  assert.throws(()=>safeGraphUrl("https://attacker.example/steal"),/unsafe continuation/);
});
