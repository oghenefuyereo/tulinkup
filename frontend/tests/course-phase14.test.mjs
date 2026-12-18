import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {courseProxyTarget} from "../src/lib/coursesProxyRules.mjs";
test("analytics, reporting and approval proxy only permit exact POST paths",()=>{
 const c=randomUUID(),q=new URLSearchParams();
 for(const action of ["analytics","moderation","report"]){
  const p=[c,action];assert.equal(courseProxyTarget("POST",p,q),"/api/courses/"+p.join("/"));
  assert.equal(courseProxyTarget("GET",p,q),null);assert.equal(courseProxyTarget("POST",[...p,"extra"],q),null);assert.equal(courseProxyTarget("POST",p,new URLSearchParams("scope=other")),null);
 }
 assert.equal(courseProxyTarget("POST",[c,"admin"],q),null);
});
