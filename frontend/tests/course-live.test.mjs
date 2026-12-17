import test from "node:test";
import assert from "node:assert/strict";
import {courseProxyTarget} from "../src/lib/coursesProxyRules.mjs";
import {localInput,sessionTime} from "../src/lib/courseSessionTime.mjs";
process.env.TZ="America/Toronto";
const id="12345678-abcd-4f00-8aaa-0123456789ab",now=Date.parse("2027-01-01T00:00Z");
test("Schedule endpoint accepts POST only",()=>{
 const route=method=>courseProxyTarget(method,[id,"session"],new URLSearchParams());
 assert.equal(route("POST"),"/api/courses/"+id+"/session");assert.equal(route("GET"),null);
});
test("No client attendance endpoint",()=>assert.equal(courseProxyTarget("POST",[id,"attendance"],new URLSearchParams()),null));
test("Local time round trip",()=>{
 const utc=sessionTime("2027-06-01T10:00",now);
 assert.equal(utc,"2027-06-01T14:00:00.000Z");assert.equal(localInput(new Date(utc)),"2027-06-01T10:00");
});
for(const value of ["2027-03-14T02:30","2026-12-01T10:00","2028-02-01T12:00",""])test("Invalid local time "+value,()=>assert.equal(sessionTime(value,now),null));
