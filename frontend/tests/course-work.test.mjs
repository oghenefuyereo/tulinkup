import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {courseProxyTarget} from "../src/lib/coursesProxyRules.mjs";
const path=[randomUUID(),"work"],file=[...path,randomUUID(),randomUUID(),"pdf"];
for(const segments of [path,file]){
 test("Submission proxy "+segments.length,()=>{
  assert.equal(courseProxyTarget("POST",segments,new URLSearchParams()),"/api/courses/"+segments.join("/"));
  assert.equal(courseProxyTarget("GET",segments,new URLSearchParams()),null);
  assert.equal(courseProxyTarget("POST",segments,new URLSearchParams("userId=1")),null);
  assert.equal(courseProxyTarget("POST",[...segments,"other"],new URLSearchParams()),null);
 });
}
