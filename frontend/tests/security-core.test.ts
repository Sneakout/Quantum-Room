import assert from "node:assert/strict";
import test from "node:test";
import { normalizedRateScope, originAllowed, ratePolicy, securityConfigurationErrors } from "../lib/security-core.ts";

test("same-origin browser mutations are accepted", () => {
  assert.equal(originAllowed({ method:"POST",pathname:"/api/meetings",origin:"https://room.example.com",requestOrigin:"https://room.example.com",hasSessionCookie:true }), true);
});

test("cross-origin and originless session mutations are rejected", () => {
  assert.equal(originAllowed({ method:"DELETE",pathname:"/api/session",origin:"https://evil.example",requestOrigin:"https://room.example.com",hasSessionCookie:true }), false);
  assert.equal(originAllowed({ method:"POST",pathname:"/api/meetings",origin:null,requestOrigin:"https://room.example.com",hasSessionCookie:true }), false);
});

test("signed machine and federated callbacks do not depend on browser Origin", () => {
  assert.equal(originAllowed({ method:"PATCH",pathname:"/api/scim/v2/Users/1",origin:null,requestOrigin:"https://room.example.com",hasSessionCookie:false }), true);
  assert.equal(originAllowed({ method:"POST",pathname:"/api/auth/sso/saml/callback",origin:"https://idp.example.com",requestOrigin:"https://room.example.com",hasSessionCookie:false }), true);
});

test("sensitive endpoints receive stricter limits", () => {
  assert.equal(normalizedRateScope("/api/session"), "authentication");
  assert.equal(ratePolicy("authentication", "POST").limit, 10);
  assert.ok(ratePolicy("ai-memory", "POST").limit < ratePolicy("api", "POST").limit);
});

test("production refuses weak or incomplete security configuration", () => {
  const errors=securityConfigurationErrors({NODE_ENV:"production",APP_URL:"http://room.example.com",SESSION_SECRET:"short",RATE_LIMIT_SECRET:"replace-me",MEETING_INVITE_SECRET:"short",INTEGRATION_WORKER_SECRET:"short",TRUSTED_ORIGINS:"*",OPENAI_API_KEY:"ROTATE_REQUIRED"});
  assert.ok(errors.length >= 7);
  assert.deepEqual(securityConfigurationErrors({NODE_ENV:"production",APP_URL:"https://room.example.com",SESSION_SECRET:"s".repeat(40),RATE_LIMIT_SECRET:"r".repeat(40),MEETING_INVITE_SECRET:"m".repeat(40),INTEGRATION_WORKER_SECRET:"w".repeat(40),TRUSTED_ORIGINS:"https://admin.room.example.com",OPENAI_API_KEY:"configured-elsewhere"}),[]);
});
