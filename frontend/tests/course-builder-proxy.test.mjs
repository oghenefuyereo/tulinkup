import test from "node:test";
import assert from "node:assert/strict";
import {courseProxyTarget} from "../src/lib/coursesProxyRules.mjs";
const c="11111111-1111-4111-8111-111111111111",l="22222222-2222-4222-8222-222222222222",m="33333333-3333-4333-8333-333333333333";
const route=(method,s,q="")=>courseProxyTarget(method,s,new URLSearchParams(q));
test("Course builder accepts only its outline and optional selected lesson",()=>{assert.equal(route("GET",[c,"builder"]),"/api/courses/"+c+"/builder");assert.equal(route("GET",[c,"builder"],"lessonId="+l),"/api/courses/"+c+"/builder?lessonId="+l);});
test("Course lesson mutation and media endpoints are allowlisted",()=>{for(const [method,s] of [["POST",[c,"content"]],["POST",[c,"lessons",l,"video"]],["POST",[c,"lessons",l,"pdf"]],["POST",[c,"lessons",l,"media",m,"remove"]],["GET",[c,"lessons",l,"media",m,"access"]]])assert.equal(route(method,s),"/api/courses/"+s.join("/"));});
test("Unknown course routes, wrong methods, traversal and malformed UUIDs denied",()=>{for(const [method,s] of [["POST",[c,"publish"]],["GET",[c,"content"]],["DELETE",[c,"lessons",l,"media",m,"remove"]],["GET",[c,"lessons",l,"media",m,"remove"]],["POST",[c,"lessons","..","pdf"]],["GET",[c,"lessons",l,"media","other","access"]],["GET",[c,"builder","extra"]]])assert.equal(route(method,s),null);});
test("Query parameters cannot override identity, scope or route",()=>{for(const q of ["actorId=2","scope=other","lessonId=missing","lessonId="+l+"&lessonId="+m])assert.equal(route("GET",[c,"builder"],q),null);assert.equal(route("POST",[c,"content"],"lessonId="+l),null);assert.equal(route("GET",[c,"lessons",l,"media",m,"access"],"actorId=2"),null);});
