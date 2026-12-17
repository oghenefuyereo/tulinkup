import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {courseProxyTarget} from "../src/lib/coursesProxyRules.mjs";
const c=randomUUID(),l=randomUUID();
for(const route of ["activity","submit-quiz"])test(route+" is a scoped POST without URL parameters",()=>{
  const path=[c,"lessons",l,route];
  const proxy=(method,s=path,query="")=>courseProxyTarget(method,s,new URLSearchParams(query));
  assert.equal(proxy("POST"),"/api/courses/"+path.join("/"));
  for(const method of ["GET","PUT","DELETE","PATCH"])assert.equal(proxy(method),null);
  for(const q of ["scope=other","answers=1","tutorId=3"])assert.equal(proxy("POST",path,q),null);
  for(const s of [[...path,"key"],[c,"lessons","..",route],[c,"lessons",l,"answers"],["admin","lessons",l,route]])assert.equal(proxy("POST",s),null);
});
