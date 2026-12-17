import test from "node:test";
import assert from "node:assert/strict";
import {courseProxyTarget} from "../src/lib/coursesProxyRules.mjs";
for(const [method,path,query,expected] of [
  ["POST","portfolio","","/api/courses/portfolio"],
  ["POST","portfolio","userId=2",null],["POST","portfolio/1","",null],
  ["GET","portfolio","",null],["DELETE","portfolio","",null],
  ["POST","portfolio/../admin","",null]
])test(method+" "+path+" "+query,()=>assert.equal(courseProxyTarget(method,path.split("/"),new URLSearchParams(query)),expected));
