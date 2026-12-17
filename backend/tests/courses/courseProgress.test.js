"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {randomUUID}=require("node:crypto");
const {createCourseContentService}=require("../../src/services/courseContentService");
const {verification}=require("../../src/routes/courseVerification");
const c=randomUUID(),l=randomUUID(),id=randomUUID(),scope="https://example.test";
const student={role:"student",userId:7},tutor={role:"tutor",userId:4};
function setup(code){
 const calls=[];
 const database={query:async({text,values})=>{
  calls.push({text,values});
  if(code)throw Object.assign(new Error("secret"),{code});
  return {rowCount:1,rows:[{result:{name:"Learner",title:"Colour",issuedAt:"2026-12-17",email:"secret"}}]};
 }};
 return {s:createCourseContentService({database,scope}),calls};
}
test("Progress derives session actor and origin",async()=>{
 const {s,calls}=setup();await s.complete(student,c,{lessonId:l});
 assert.deepEqual(calls[0].values,["7",c,l,scope]);assert.match(calls[0].text,/course_complete_lesson/);
});
for(const bad of [{scope},{actorId:9},{percent:100},{completed:true},{lessonId:"unknown"},{marks:100}]){
 test("Reject injected "+Object.keys(bad)[0],()=>{const {s,calls}=setup();
 assert.throws(()=>s.complete(student,c,{lessonId:l,...bad}),{status:400});assert.equal(calls.length,0);});
}
test("Only tutors can request roster",async()=>{
 const {s,calls}=setup();assert.throws(()=>s.roster(student,c,{offset:0}),{status:403});
 await s.roster(tutor,c,{offset:12});assert.deepEqual(calls[0].values,["4",c,scope,12]);
});
test("Pagination bounds",()=>{const {s}=setup();for(const offset of [null,-1,0.5,100001,"0"]){
 assert.throws(()=>s.roster(tutor,c,{offset}));assert.throws(()=>s.awards(student,{offset}));}});
test("Sharing needs explicit boolean and ID",async()=>{
 const {s,calls}=setup();
 for(const bad of [{certificateId:id},{shared:true},{shared:"true",certificateId:id},{actorId:5}])assert.throws(()=>s.awards(student,{offset:0,...bad}));
 for(const shared of [true,false])await s.awards(student,{offset:0,certificateId:id,shared});
 assert.deepEqual(calls[1].values,["7",scope,0,id,false]);
});
test("Listing cannot mutate sharing",async()=>{const {s,calls}=setup();await s.awards(student,{offset:6});assert.deepEqual(calls[0].values,["7",scope,6,null,null]);});
test("Public fields are allowlisted",async()=>{const {s,calls}=setup();assert.deepEqual(await s.verify(id),{id,name:"Learner",title:"Colour",issuedAt:"2026-12-17"});assert.deepEqual(calls[0].values,[id,scope]);});
function response(){return {code:200,set(k,v){this[k]=v;},status(n){this.code=n;return this;},json(data){this.body=data;}};}
for(const [code,status] of [["P0404",404],["08006",503]]){
 test("Lookup hides backend error "+code,async()=>{
 const res=response();await verification(setup(code).s,()=>true)({params:{id},query:{}},res);
 assert.equal(res.code,status);assert.equal(res["Cache-Control"],"private, no-store");assert.deepEqual(res.body,{success:false});});
}
test("Disabled lookup, malformed IDs and query overrides do not call DB",async()=>{
 const {s,calls}=setup();
 for(const [enabled,value,query] of [[false,id,{}],[true,"foo",{}],[true,id,{scope}]]){
 const res=response();await verification(s,()=>enabled)({params:{id:value},query},res);assert.equal(res.code,404);}
 assert.equal(calls.length,0);
});
