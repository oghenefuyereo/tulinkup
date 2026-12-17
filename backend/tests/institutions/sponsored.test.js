"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {randomUUID,createHash}=require("node:crypto");
const {createPortal}=require("../../src/services/institutionPortal");
const origin="https://example.invalid",session="9".repeat(64),intake=randomUUID(),student={role:"student",userId:"11"};
const api=createPortal({origin,db:{async query(sql,args){return {rows:[{value:{sql,args}}]};}}});
process.env.CAMPUS_MEMBERSHIP_ENABLED="true";
const body={op:"applySponsored",intake,subject:" Design ",experience:"Two years of tutoring",consent:true};
test("Authenticated student applies for a specific intake",async()=>{
 const {args,sql}=await api.campus(body,student);
 assert.match(sql,/sponsored_student/);assert.deepEqual(args,[origin,"11","applySponsored",{intake,subject:"Design",experience:body.experience,consent:true}]);
});
for(const change of [{student:"33"},{status:"shortlisted"},{experience:" "},{subject:"x"},{intake:"no"},{consent:false},{consent:"true"}]){
 test("Reject "+JSON.stringify(change),()=>assert.rejects(api.campus({...body,...change},student),{code:"22023"}));
}
test("Staff cannot apply as a student",()=>assert.rejects(api.campus(body,{role:"admin",userId:"1"}),{code:"42501"}));
test("Opportunity and withdrawal use session subject",async()=>{
 for(const b of [{op:"opportunities"},{op:"withdrawSponsored",intake}])assert.equal((await api.campus(b,student)).args[1],"11");
});
test("Staff decision requires valid session and action",async()=>{
 const b={op:"decideSponsored",intake,id:randomUUID(),decision:"shortlisted",session};
 const {sql,args}=await api.portal(b);assert.match(sql,/sponsored_school/);assert.equal(args[2],createHash("sha256").update(session).digest("hex"));
 for(const delta of [{decision:"paid"},{school:"22"},{id:"no"}])await assert.rejects(api.portal({...b,...delta}),{code:"22023"});
});
test("Opening requires terms",async()=>{
 await assert.rejects(api.portal({op:"openSponsored",intake,terms:"",session}),{code:"22023"});
 await api.portal({op:"openSponsored",intake,terms:"School pays directly",session});
});
test("Only a super admin can authorize intake",async()=>{
 const b={application:randomUUID(),op:"enable",campus:"33"};
 await assert.rejects(api.link(b,student),{code:"42501"});
 const {sql,args}=await api.link(b,{role:"admin",userId:"3",adminAccess:{tier:"super_admin"},sessionVersion:0,sessionDigest:session});
 assert.match(sql,/sponsored_admin/);assert.deepEqual(args,[origin,"3",0,session,b.application,"enable","33"]);
});
