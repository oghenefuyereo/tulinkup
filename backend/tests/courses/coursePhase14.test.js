"use strict";
const test=require("node:test"),assert=require("node:assert/strict"),{randomUUID}=require("node:crypto");
const {createCourseContentService}=require("../../src/services/courseContentService");
const {createAdminCourseService,parse}=require("../../src/services/adminCourseService");
const course=randomUUID(),lesson=randomUUID(),media=randomUUID(),report=randomUUID(),scope="https://example.test",tutor={role:"tutor",userId:1},student={role:"student",userId:2};
const admin={role:"admin",userId:"9",adminAccess:{tier:"super_admin"}};
function setup(){const calls=[];return {calls,s:createCourseContentService({scope,database:{query:async q=>{calls.push(q);return {rowCount:1,rows:[{result:{saved:true}}]};}}})};}
test("analytics and approval requests restricted to tutor and server scope",async()=>{
 const {s,calls}=setup();await s.analytics(tutor,course,{});await s.moderation(tutor,course,{action:"submit"});
 assert.deepEqual(calls[0].values,["1",course,scope]);assert.deepEqual(calls[1].values,["1",course,scope,"submit"]);
 assert.throws(()=>s.analytics(student,course,{}),{status:403});assert.throws(()=>s.moderation(student,course,{action:"submit"}),{status:403});
 assert.throws(()=>s.moderation(tutor,course,{action:"approve"}),{status:400});assert.throws(()=>s.analytics(tutor,course,{scope:"other"}),{status:400});
});
test("reports enforce reason and bounded detail",async()=>{
 const {s,calls}=setup();await s.report(student,course,{reason:"misleading",detail:" Concern "});
 assert.deepEqual(calls[0].values,["2",course,scope,"misleading","Concern"]);
 for(const b of [{reason:"fake",detail:"x"},{reason:"other",detail:" "},{reason:"other",detail:"x".repeat(2001)},{reason:"other",detail:"x",reporterId:1}])assert.throws(()=>s.report(student,course,b),{status:400});
});
test("admin moderation strictly validates version, action, scope and reason",()=>{
 const b={action:"approve",courseId:course,expectedState:"pending",fingerprint:"a".repeat(64),note:"Reviewed"};
 assert.deepEqual(parse(b).data,{courseId:course,expectedState:"pending",fingerprint:"a".repeat(64),note:"Reviewed"});
 for(const patch of [{fingerprint:"bad"},{note:" "},{expectedState:"fake"},{scope:"other"},{action:"publish"}])assert.throws(()=>parse({...b,...patch}),{status:400});
 assert.throws(()=>parse({action:"resolve",courseId:course,reportId:report,note:""}),{status:400});
});
test("admin revalidates MFA within transaction before RPC; signs only authorized media",async()=>{
 const calls=[];let verified=false;
 const run=createAdminCourseService({scope,transaction:async(id,fn)=>{assert.equal(id,"9");return fn({query:async(sql,values)=>{assert.equal(verified,true);calls.push({sql,values});return {rowCount:1,rows:[{result:{kind:"video",playbackId:"fixture"}}]};}});},
 verify:async(_client,a,p)=>{assert.equal(a,admin);assert.equal(p,"super_admin");verified=true;},
 signMedia:(access,c,l,m)=>{assert.equal(access.playbackId,"fixture");assert.deepEqual([c,l,m],[course,lesson,media]);return {kind:"video",playbackUrl:"https://stream.mux.com/fixture.m3u8"};}});
 await assert.rejects(run({...admin,adminAccess:{tier:"admin"}},{action:"list",filter:"all",offset:0}),{status:403});
 const result=await run(admin,{action:"media",courseId:course,lessonId:lesson,mediaId:media});
 assert.equal(result.kind,"video");assert.deepEqual(calls[0].values,["9",scope,"media",JSON.stringify({courseId:course,lessonId:lesson,mediaId:media})]);
});
test("admin unpublish uses existing live service readiness and protects active classes",async()=>{
 const calls=[];
 const run=createAdminCourseService({scope,liveReady:()=>true,verify:async()=>{},transaction:async(_id,fn)=>fn({query:async(sql,values)=>{calls.push({sql,values});if(calls.length===2)throw Object.assign(Error("active"),{code:"P0412"});}})});
 await assert.rejects(run(admin,{action:"suspend",courseId:course,expectedState:"published",fingerprint:"a".repeat(64),note:"Concern"}),{status:412});
 assert.deepEqual(calls[0].values,["true"]);
});
