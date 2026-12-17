import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {courseProxyTarget} from "../src/lib/coursesProxyRules.mjs";
const c=randomUUID(),l=randomUUID(),m=randomUUID();
const path=(method,segments,q="")=>courseProxyTarget(method,segments,new URLSearchParams(q));
test("Discovery query permits bounded filters and encodes search text",()=>{
  assert.equal(path("GET",["catalog"],"view=discover&q=Graphic+Design&level=all&offset=0"),"/api/courses/catalog?view=discover&q=Graphic+Design&level=all&offset=0");
  for(const q of ["user=1","q=one&q=two","scope=prod","q="+"a".repeat(101),"limit=200"])assert.equal(path("GET",["catalog"],q),null);
});
test("Only specified learner and publication routes are exposed",()=>{
  for(const [method,s] of [["GET",[c,"overview"]],["POST",[c,"publication"]],["POST",[c,"enrol"]],["POST",[c,"study"]],["GET",[c,"study",l,"media",m]]]){
    assert.equal(path(method,s),"/api/courses/"+s.join("/"));
    assert.equal(path(method==="GET"?"POST":"GET",s),null);
    assert.equal(path(method,s,"actor=3"),null);
  }
});
test("No direct asset paths or privileged course actions",()=>{
  for(const s of [[c,"study","..","media",m],[c,"study",l,"media","foo"],[c,"study",l,"media",m,"raw"],[c,"roster"],[c,"enrol",l],["catalog",".."]]){
    assert.equal(path("GET",s),null);assert.equal(path("POST",s),null);
  }
});
