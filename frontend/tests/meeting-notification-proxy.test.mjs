import test from "node:test";
import assert from "node:assert/strict";
import {meetingProxyTarget as target} from "../src/lib/meetingsProxyRules.mjs";
test("allow exactly the public POST stop endpoint",()=>{
  assert.equal(target("POST",["email-invitation","stop"],new URLSearchParams()),"/api/meetings/email-invitation/stop");
  for(const method of ["GET","DELETE","PATCH"])assert.equal(target(method,["email-invitation","stop"],new URLSearchParams()),null);
  assert.equal(target("POST",["email-invitation","stop"],new URLSearchParams("token=secret")),null);
  assert.equal(target("POST",["email-invitation","stop","extra"],new URLSearchParams()),null);
});
