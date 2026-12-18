"use strict";
const test=require("node:test"),assert=require("node:assert/strict"),{randomUUID}=require("node:crypto");
const {createCourseContentService}=require("../../src/services/courseContentService");
const {createCourseMediaWorker}=require("../../src/workers/courseMediaWorker");
const scope="https://example.test",course=randomUUID(),id=randomUUID(),student={role:"student",userId:7},tutor={role:"tutor",userId:4};
function setup(){
 const calls=[];const service=createCourseContentService({scope,database:{query:async q=>{calls.push(q);return {rowCount:1,rows:[{result:{saved:true}}]};}}});return {service,calls};
}
test("notices list is scoped and strictly validated",async()=>{
 const {service:s,calls}=setup();await s.notices(student,course,{action:"list",offset:0});
 assert.deepEqual(calls[0].values,["7",course,scope,"list",null,null,null,null,0]);
 for(const b of [{action:"list",offset:-1},{action:"list",offset:0,scope:"other"},{action:"list",offset:"0"}])assert.throws(()=>s.notices(student,course,b));
});
test("announcement request is tutor-only and binds idempotency ID",async()=>{
 const {service:s,calls}=setup(),b={action:"publish",announcementId:id,title:"  Update ",body:"Class news"};
 assert.throws(()=>s.notices(student,course,b),{status:403});assert.throws(()=>s.notices(tutor,course,{...b,body:" "}),{status:400});
 await s.notices(tutor,course,b);assert.deepEqual(calls[0].values,["4",course,scope,"publish",id,"Update","Class news",null,null]);
});
test("deadline supports setting and clearing only valid values",async()=>{
 const {service:s,calls}=setup(),b={action:"deadline",activityId:id,dueAt:"2026-12-20T12:00:00.000Z"};
 assert.throws(()=>s.notices(student,course,b),{status:403});
 for(const dueAt of ["tomorrow","2026-02-30T12:00:00.000Z","2026-12-20T12:00:00+01:00",123])assert.throws(()=>s.notices(tutor,course,{...b,dueAt}),{status:400});
 await s.notices(tutor,course,b);await s.notices(tutor,course,{...b,dueAt:null});await s.dueNotifications();
 assert.deepEqual(calls[0].values,["4",course,scope,"deadline",id,null,null,b.dueAt,null]);
 assert.equal(calls[1].values[7],null);assert.deepEqual(calls[2].values,[scope]);
});
test("existing course worker runs due reminders without blocking media claims on failure",async()=>{
 let due=0,claims=0,resolve;const done=new Promise(r=>{resolve=r;});
 const worker=createCourseMediaWorker({service:{dueNotifications:async()=>{due++;throw Error("fixture");},claim:async()=>{claims++;resolve();return {job:null};}},intervalMs:10000});
 worker.start();await done;await worker.stop();assert.equal(due,1);assert.equal(claims,1);
});
