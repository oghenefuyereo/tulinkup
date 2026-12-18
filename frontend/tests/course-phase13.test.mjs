import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {courseProxyTarget} from "../src/lib/coursesProxyRules.mjs";
test("marketplace allowlist restricts action and signed-video paths",()=>{
 const c=randomUUID(),m=randomUUID(),path=[c,"marketplace"],video=[...path,"video",m],q=new URLSearchParams();
 assert.equal(courseProxyTarget("POST",path,q),"/api/courses/"+path.join("/"));
 assert.equal(courseProxyTarget("GET",video,q),"/api/courses/"+video.join("/"));
 assert.equal(courseProxyTarget("GET",path,q),null);
 assert.equal(courseProxyTarget("POST",video,q),null);
 assert.equal(courseProxyTarget("GET",[...video,"extra"],q),null);
 assert.equal(courseProxyTarget("GET",video,new URLSearchParams("scope=bad")),null);
 assert.equal(courseProxyTarget("GET",["catalog"],new URLSearchParams("view=wishlist")),"/api/courses/catalog?view=wishlist");
});
