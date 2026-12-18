"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {randomUUID,createHash}=require("node:crypto");
const {validate,createRecruitment}=require("../../src/services/recruitment");
const session="e".repeat(64),id=randomUUID(),job=randomUUID(),teamId=randomUUID(),origin="https://stage.example";
const validateEmployer=b=>validate("employer",{...b,session},origin);
const desk={op:"desk",section:"overview",filter:"all",page:0};
const invite={op:"inviteRecruiter",email:"Hiring@acme.example"};
const decision={op:"decision",state:"shortlisted",id,job,revision:1,note:"",url:"",teamId};
for(const b of [desk,invite,{op:"team",page:0},{op:"reviewApplicant",id},{op:"acceptTeam",id},{op:"removeTeam",id},{op:"preferences",home:"messages"}]){
 test("Employer session and strict keys for "+b.op,()=>{
  assert.ok(validateEmployer(b));
  assert.throws(()=>validate("employer",b,origin));
  assert.throws(()=>validateEmployer({...b,owner:id}));
  for(const mode of ["student","school","admin"])assert.throws(()=>validate(mode,b,origin));
 });
}
test("Dashboard validates navigation, pagination and preferences",()=>{
 for(const section of ["applicants","messages","notifications","pipeline","interviews"])assert.equal(validateEmployer({...desk,section}).section,section);
 for(const b of [{...desk,page:-1},{...desk,page:0.1},{...desk,section:"unknown"},{...desk,filter:"private"},{op:"preferences",home:"https://example.org"}])assert.throws(()=>validateEmployer(b));
});
test("Recruiter permissions are restricted",()=>{
 for(const b of [{...desk,section:"applicants",teamId},decision,{op:"resume",job,id,revision:2,teamId},{op:"work",id,teamId},{op:"reviewApplicant",id,teamId}])assert.equal(validateEmployer(b).teamId,teamId);
 for(const b of [{...desk,teamId},{...decision,state:"hired"},{...decision,teamId:"bad"},{op:"thread",id,before:"",teamId},{op:"account",teamId},{op:"close",job,teamId}])assert.throws(()=>validateEmployer(b));
});
test("Team invitation emails follow database approval and contain no credential",async()=>{
 const calls=[],mail=[];
 const svc=createRecruitment({origin,db:{query:async(_,args)=>{calls.push(args);return {rows:[{value:{id,company:"Company"}}]};}},mail:async msg=>{mail.push(msg);return {sent:true};}});
 assert.deepEqual(await svc.call("employer",{session,...invite}),{saved:true,sent:true});
 assert.equal(calls[0][4],createHash("sha256").update(session).digest("hex"));
 assert.equal(mail[0].to,"hiring@acme.example");
 assert.ok(mail[0].text.includes(origin+"/employers"));
 assert.ok(!JSON.stringify(mail).includes(session));
});
test("Failed team authorization sends no email",async()=>{
 let count=0;
 const svc=createRecruitment({origin,db:{query:async()=>{throw new Error("Denied");}},mail:async()=>{count++;}});
 await assert.rejects(svc.call("employer",{session,...invite}));
 assert.equal(count,0);
});
test("Mail failure leaves the in-app invitation accessible",async()=>{
 const svc=createRecruitment({origin,db:{query:async()=>({rows:[{value:{id,company:"Company"}}]})},mail:async()=>{throw new Error("offline");}});
 assert.deepEqual(await svc.call("employer",{session,...invite}),{saved:true,sent:false});
});
