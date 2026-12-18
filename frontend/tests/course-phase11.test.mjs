import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {courseProxyTarget} from "../src/lib/coursesProxyRules.mjs";
import {mergeRanges,resumePosition,SPEEDS} from "../src/lib/courseVideoLearning.mjs";
const path=[randomUUID(),"lessons",randomUUID(),"media",randomUUID(),"learning"];
test("video learning proxy allows only bounded POST route",()=>{
 assert.equal(courseProxyTarget("POST",path,new URLSearchParams()),"/api/courses/"+path.join("/"));
 assert.equal(courseProxyTarget("GET",path,new URLSearchParams()),null);
 assert.equal(courseProxyTarget("POST",path,new URLSearchParams("scope=other")),null);
 assert.equal(courseProxyTarget("POST",[...path,"extra"],new URLSearchParams()),null);
});
const ranges=items=>({length:items.length,start:i=>items[i][0],end:i=>items[i][1]});
test("played intervals merge without treating a seek as watched",()=>{
 assert.deepEqual(mergeRanges([[0,40]],ranges([[35,50],[90,100]]),100,true),[[0,50],[90,100]]);
 assert.deepEqual(mergeRanges([[0,50],[90,100]],ranges([[50,90]]),100),[[0,100]]);
 assert.deepEqual(mergeRanges([],ranges([[0,0.5]]),100),[]);
 assert.deepEqual(mergeRanges([],ranges([[0,5.2]]),5.2,true),[[0,6]]);
});
test("resume bounds and speed options",()=>{
 assert.equal(resumePosition(30,100),30);assert.equal(resumePosition(100,100),0);assert.equal(resumePosition(-1,100),0);
 assert.deepEqual(SPEEDS,[0.5,0.75,1,1.25,1.5,1.75,2]);
});
