"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {parse,safeUrl,createPlatformAnnouncements,createAnnouncementWorker}=require("../src/services/platformAnnouncements");
const draft={action:"create",id:"8327a98d-4cce-44b6-94d9-5c031cb6011b",title:"Courses",body:"Learn today",audience:"everyone",image_url:null,action_url:"/courses",action_label:"Explore",starts_at:"2026-12-18T10:00:00.000Z",ends_at:null,published:true,pinned:true,notify:true};
test("valid announcement action, all audience choices and schedule",()=>{
 for(const audience of ["everyone","student","tutor","institution"])assert.equal(parse({...draft,audience}).data.audience,audience);
 assert.equal(parse({...draft,action:"update",version:1}).version,1);
 assert.equal(parse({action:"delete",id:draft.id,version:0}).action,"delete");
});
test("invalid announcement fields, target, schedule, and unsafe links fail",()=>{
 for(const change of [{audience:"admin"},{title:" "},{body:"x".repeat(4001)},{notify:"true"},{ends_at:"2026-12-17T10:00:00.000Z"},{starts_at:"2026-02-31T10:00:00.000Z"},{action_url:"javascript:alert(1)"},{action_url:"//evil.test"},{action_url:"/\\evil.test"},{action_url:"/%2fevil.test"},{action_label:null},{image_url:"data:text/html,test"},{scope:"other"}]) assert.throws(()=>parse({...draft,...change}));
 assert.equal(safeUrl("https://example.com/p.png",true),"https://example.com/p.png");
 assert.equal(safeUrl("/images/logo.png",true),"/images/logo.png");
});
test("admin call rejects non-super-admin and forwards only verified actor and configured scope",async()=>{
 const calls=[],s=createPlatformAnnouncements({scope:"https://stage.test",db:{query:async(...a)=>{calls.push(a);return {rows:[{result:{item:{id:draft.id}}}]};}}});
 for(const user of [null,{role:"student"},{role:"admin",adminAccess:{tier:"admin"}}])await assert.rejects(s.admin(user,draft));
 assert.equal(calls.length,0);
 const user={role:"admin",adminAccess:{tier:"super_admin"},userId:"2",sessionVersion:4,sessionDigest:"digest"};
 await s.admin(user,draft);
 assert.deepEqual(calls[0][1].slice(0,7),["https://stage.test","2",4,"digest","create",draft.id,null]);
});
test("public list uses authenticated viewer and hashes school token without returning it",async()=>{
 const calls=[],s=createPlatformAnnouncements({scope:"https://stage.test",db:{query:async(...a)=>{calls.push(a);return {rows:[{result:{items:[]}}]};}}});
 await s.list(null,0);await s.list({userId:"7"},20);await s.list(null,0,"a".repeat(64));
 assert.deepEqual(calls[0][1],["https://stage.test",null,null,0]);
 assert.deepEqual(calls[1][1],["https://stage.test","7",null,20]);
 assert.match(calls[2][1][2],/^[a-f0-9]{64}$/);assert.notEqual(calls[2][1][2],"a".repeat(64));
 await assert.rejects(s.list(null,0,"bad"));await assert.rejects(s.list(null,-1));
});
test("worker does not overlap poll cycles and stops cleanly",async()=>{
 let calls=0,finish;const worker=createAnnouncementWorker({service:{due:()=>{calls++;return new Promise(r=>{finish=r;});}},intervalMs:1});
 worker.start();worker.start();await new Promise(r=>setTimeout(r,5));assert.equal(calls,1);
 const stopped=worker.stop();finish(0);await stopped;await new Promise(r=>setTimeout(r,5));assert.equal(calls,1);
});
