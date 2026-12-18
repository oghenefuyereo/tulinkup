"use strict";
const test=require("node:test"),assert=require("node:assert/strict"),{randomUUID}=require("node:crypto");
const {createCourseContentService}=require("../../src/services/courseContentService");
const scope="https://example.test",course=randomUUID(),lesson=randomUUID(),threadId=randomUUID(),replyId=randomUUID(),student={role:"student",userId:7},tutor={role:"tutor",userId:4};
function setup(){const calls=[];return {calls,service:createCourseContentService({scope,database:{query:async q=>{calls.push(q);return {rowCount:1,rows:[{result:{saved:true}}]};}}})};}
test("discussion list and writes use authenticated actor and fixed scope",async()=>{
 const {service:s,calls}=setup();
 for(const body of [{action:"list",filter:"lesson",lessonId:lesson,offset:0},{action:"create",threadId,title:"Question",body:"Text",lessonId:lesson},{action:"reply",threadId,replyId,body:"Answer"},{action:"accept",threadId,replyId,accepted:true},{action:"remove_reply",threadId,replyId},{action:"remove_thread",threadId},{action:"detail",threadId,offset:0}]){
  await s.discussion(student,course,body);
  const {action,...payload}=body;assert.deepEqual(calls.at(-1).values.slice(0,4),["7",course,scope,action]);assert.deepEqual(JSON.parse(calls.at(-1).values[4]),payload);
 }
});
test("discussion pin is tutor-only and strictly boolean",async()=>{
 const {service:s,calls}=setup(),b={action:"pin",threadId,pinned:true};
 assert.throws(()=>s.discussion(student,course,b),{status:403});
 assert.throws(()=>s.discussion(tutor,course,{...b,pinned:"true"}),{status:400});
 await s.discussion(tutor,course,b);assert.equal(calls.length,1);
});
test("discussion request rejects unexpected fields, invalid ids, pages and content",()=>{
 const {service:s}=setup();
 for(const b of [{action:"list",filter:"all",offset:-1},{action:"list",filter:"general",offset:0,lessonId:lesson},{action:"list",filter:"lesson",offset:0},{action:"list",filter:"all",offset:100001},{action:"create",threadId,title:" ",body:"x"},{action:"create",threadId,title:"x",body:"x".repeat(4001)},{action:"reply",threadId,replyId:"bad",body:"x"},{action:"detail",threadId,offset:0,scope:"other"},{action:"accept",threadId,replyId,accepted:1},{action:"unknown"}])assert.throws(()=>s.discussion(student,course,b),{status:400});
});
