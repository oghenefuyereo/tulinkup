import {test} from "node:test";
import assert from "node:assert/strict";
import {courseProxyTarget} from "../src/lib/coursesProxyRules.mjs";
const id="aa7a54a5-92d2-4bd5-bf90-eaf4beecddb1";
const path=(method,segments,query="")=>courseProxyTarget(method,segments,new URLSearchParams(query));
test("course workspace supports bounded list and draft mutations",()=>{
  assert.equal(path("GET",undefined,"status=draft&limit=12&offset=0"),"/api/courses?status=draft&limit=12&offset=0");
  assert.equal(path("POST",[]),"/api/courses");
  assert.equal(path("PATCH",[id]),"/api/courses/"+id);
  assert.equal(path("PATCH",[id,"status"]),"/api/courses/"+id+"/status");
});
test("course proxy rejects traversal, extra query parameters, publishing and duplicate keys",()=>{
  for(const [method,segments,query] of [["POST",["publish"]],["DELETE",[id]],["PATCH",["../../admin"]],["PATCH",[id,"publish"]],["GET",[],"actorId=3"],["GET",[],"limit=1&limit=2"],["POST",[],"status=draft"],["GET",[],"status="+"x".repeat(13)],["GET",["http://example.invalid"]],["GET",[id,"status"]]]){
    assert.equal(path(method,segments,query),null);
  }
});
