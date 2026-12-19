"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {randomUUID}=require("node:crypto");
const {createRecruitment,validate}=require("../../src/services/recruitment");
const origin="https://staging.example";
const id=randomUUID(),session="1".repeat(64);
const edit={op:"editJob",id,revision:3,session,title:"Designer",type:"Internship",location:"Ontario",arrangement:"Remote",pay:"CAD 25",description:"Work with our team on brand and product design.",deadline:"2027-01-01T12:00:00.000Z"};
const criteria={query:" design ",filter:"all",location:" Toronto ",days:"7",type:"Internship",arrangement:"Remote"};
const browse={op:"browse",page:0,...criteria,sort:"deadline"};
const alert={op:"addAlert",...criteria,consent:true};
for(const mode of ["employer","school"])test(mode+" can submit a versioned job edit",()=>{
 const v=validate(mode,edit,origin);
 assert.equal(v.info.title,"Designer");assert.equal(v.revision,3);assert.equal(v.id,id);
 assert.ok(!v.session);
});
for(const [field,value] of Object.entries({revision:0,description:"short",deadline:"invalid",company:id,session:"",type:"Campus event",pay:"",visible:true})){
 test("Reject employer edit with invalid "+field,()=>assert.throws(()=>validate("employer",{...edit,[field]:value},origin)));
}
test("School events editable",()=>assert.equal(validate("school",{...edit,type:"Campus event"},origin).info.type,"Campus event"));
test("Student cannot edit",()=>assert.throws(()=>validate("student",edit,origin)));
test("Advanced search normalizes text",()=>{
 const result=validate("student",browse,origin);assert.equal(result.query,"design");assert.equal(result.location,"Toronto");
});
test("Earlier search request accepted",()=>assert.equal(validate("student",{op:"browse",query:"",page:0,filter:"saved"},origin).filter,"saved"));
for(const [key,value] of Object.entries({days:"2",type:"Other",sort:"pay",arrangement:"other",location:123,page:-1,filter:"allStudents"})){
 test("Search rejects invalid "+key,()=>assert.throws(()=>validate("student",{...browse,[key]:value},origin)));
}
for(const [key,value] of Object.entries({consent:false,filter:"matches",student:14,email:"other@example.org"})){
 test("Alert refuses "+key,()=>assert.throws(()=>validate("student",{...alert,[key]:value},origin)));
}
test("Alert uses authenticated actor",async()=>{
 let actual;
 const svc=createRecruitment({origin,db:{query:async(_,args)=>{actual=args;return {rows:[{value:{saved:true}}]};}}});
 await svc.call("student",alert,{userId:12,role:"student"});
 assert.deepEqual(actual.slice(0,3),[origin,"student",12]);assert.equal(actual[6].consent,true);
 await svc.call("student",alert,{userId:13,role:"tutor"});
 await assert.rejects(svc.call("student",alert,{userId:13,role:"admin"}),{code:"42501"});
});
for(const op of ["pauseAlert","resumeAlert","deleteAlert"]){
 test(op+" validates owner action payload",()=>{
  assert.deepEqual(validate("student",{id,op},origin),{id});
  assert.throws(()=>validate("student",{id:"oops",op},origin));
 });
}
for(const sent of [true,false])test("Digest delivery records "+sent+" and uses a private link",async()=>{
 let message,finish;const lease=randomUUID();
 const svc=createRecruitment({origin,db:{query:async(_,args)=>{
  let result={};
  if(args[1]==="digest"){
   if(args[5]==="finish")finish=args[6];
   else if(!finish)result={id,lease,to:"student@example.org"};
  }
  return {rows:[{value:result}]};
 }},mail:async input=>{message=input;if(!sent)throw Error("offline");return {sent};}});
 await Promise.all([svc.tick(),svc.tick()]);
 assert.deepEqual(finish,{id,lease,sent});assert.equal(message.to,"student@example.org");
 assert.ok(message.text.includes(origin+"/jobs?alerts=1"));assert.ok(!message.text.includes(id));assert.ok(!message.html.includes(lease));
 assert.equal(message.idempotencyKey,"recruitment:alerts:"+id);
});
