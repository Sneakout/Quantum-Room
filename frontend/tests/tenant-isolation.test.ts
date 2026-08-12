import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

async function source(path:string){return readFile(new URL(`../${path}`,import.meta.url),"utf8")}

test("every administrative route requires session and privileged-role checks",async()=>{
  const routes=["agent-activity","agent-approvals","agents","authority-policies","data-protection","directory-mapping","enterprise","entra","google-workspace","hris","organization-graph"];
  for(const route of routes){const text=await source(`app/api/admin/${route}/route.ts`);assert.match(text,/getSession/);assert.match(text,/owner|admin/)}
});

test("SCIM group mutations prove team and member tenant ownership",async()=>{
  const text=await source("app/api/scim/v2/Groups/[id]/route.ts");
  assert.match(text,/FROM teams WHERE id=\$\{id\} AND organization_id=\$\{auth\.organizationId\}/);
  assert.match(text,/FROM organization_memberships WHERE organization_id=\$\{auth\.organizationId\} AND user_id=\$\{m\.value\}/);
  assert.doesNotMatch(text,/INSERT INTO team_memberships\(team_id,user_id\) VALUES\(\$\{id\},\$\{m\.value\}\)/);
});

test("SCIM manager resolution cannot select a global user",async()=>{
  const text=await source("app/api/scim/v2/Users/route.ts");
  assert.match(text,/SELECT user_id FROM organization_memberships/);
  assert.doesNotMatch(text,/SELECT id FROM users WHERE id::text/);
});

test("SCIM user mutation verifies tenant membership",async()=>{
  const text=await source("app/api/scim/v2/Users/[id]/route.ts");
  assert.match(text,/if\(!member\)return scimError\("User not found\."/);
  assert.match(text,/organization_id=\$\{auth\.organizationId\} AND user_id=\$\{id\}/);
});

test("all machine synchronization endpoints require worker authorization",async()=>{
  for(const name of ["agent-worker","deliver","entra-sync","google-workspace-sync","hris-sync"]){const text=await source(`app/api/integrations/${name}/route.ts`);assert.match(text,/INTEGRATION_WORKER_SECRET/);assert.match(text,/authorization/)}
});
