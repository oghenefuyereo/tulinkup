"use strict";
const test=require("node:test"),assert=require("node:assert/strict"),{randomUUID}=require("node:crypto");
const {createCourseContentService}=require("../../src/services/courseContentService");
const scope="https://example.test",course=randomUUID(),lesson=randomUUID(),requestId=randomUUID(),version=randomUUID();
const learner={role:"student",userId:7},tutor={role:"tutor",userId:4};
function setup(){
 const calls=[];
 const service=createCourseContentService({scope,database:{query:async q=>{calls.push(q);return {rowCount:1,rows:[{result:{saved:true}}]};}}});
 return {service,calls};
}
test("Gradebook derives actor/scope and bounds offset",async()=>{
 const {service:s,calls}=setup();await s.gradebook(learner,course,{offset:0});
 assert.deepEqual(calls[0].values,["7",course,scope,0]);
 for(const b of [{offset:-1},{offset:100001},{offset:"0"},{offset:0,learnerId:4},{offset:0,scope:"other"}])assert.throws(()=>s.gradebook(learner,course,b));
 assert.equal(calls.length,1);
});
test("Policy is tutor only and validates percentage",async()=>{
 const {service:s,calls}=setup();
 assert.throws(()=>s.completionPolicy(learner,course,{manualPassPercent:70}),{status:403});
 for(const value of [-1,101,0.5,"70",null])assert.throws(()=>s.completionPolicy(tutor,course,{manualPassPercent:value}),{status:400});
 await s.completionPolicy(tutor,course,{manualPassPercent:70});
 assert.deepEqual(calls[0].values,["4",course,scope,70]);
});
test("Makeup request/list binds lesson and actor",async()=>{
 const {service:s,calls}=setup();await s.makeup(learner,course,{action:"request",lessonId:lesson,note:"Missed class"});
 assert.deepEqual(calls[0].values,["7",course,scope,"request",lesson,null,null,"Missed class",null,null,null]);
 await s.makeup(tutor,course,{action:"list",offset:10});
 assert.deepEqual(calls[1].values,["4",course,scope,"list",null,null,null,null,null,null,10]);
 assert.throws(()=>s.makeup(learner,course,{action:"request",lessonId:lesson,note:"",learnerId:"8"}));
});
test("Makeup decisions are tutor only, versioned, validated",async()=>{
 const {service:s,calls}=setup(),base={requestId,version,note:"Attended"};
 for(const action of ["schedule","complete","decline"])assert.throws(()=>s.makeup(learner,course,{...base,action}),{status:403});
 assert.throws(()=>s.makeup(tutor,course,{...base,action:"complete",version:"bad"}),{status:400});
 assert.throws(()=>s.makeup(tutor,course,{...base,action:"schedule",startsAt:"tomorrow",minutes:60}),{status:400});
 await s.makeup(tutor,course,{...base,action:"schedule",startsAt:"2026-12-21T14:00:00.000Z",minutes:60});
 await s.makeup(tutor,course,{...base,action:"complete"});
 assert.deepEqual(calls[0].values,["4",course,scope,"schedule",null,requestId,version,"Attended","2026-12-21T14:00:00.000Z",60,null]);
 assert.deepEqual(calls[1].values,["4",course,scope,"complete",null,requestId,version,"Attended",null,null,null]);
});
