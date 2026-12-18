import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {courseProxyTarget} from "../src/lib/coursesProxyRules.mjs";
const id=randomUUID();
for(const route of ["gradebook","completion-policy","makeup"]){
 test("Phase 9 proxy allowlist: "+route,()=>{
  const path=[id,route];
  assert.equal(courseProxyTarget("POST",path,new URLSearchParams()),"/api/courses/"+path.join("/"));
  assert.equal(courseProxyTarget("GET",path,new URLSearchParams()),null);
  assert.equal(courseProxyTarget("POST",path,new URLSearchParams("scope=other")),null);
  assert.equal(courseProxyTarget("POST",[...path,"extra"],new URLSearchParams()),null);
 });
}
