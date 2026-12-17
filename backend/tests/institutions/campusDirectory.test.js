"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {randomUUID,createHash}=require("node:crypto");
const {createPortal}=require("../../src/services/institutionPortal");
const origin="https://example.invalid",session="9".repeat(64),listing=randomUUID(),student={role:"student",userId:"11"};
const api=createPortal({origin,db:{async query(sql,args){return {rows:[{value:{sql,args}}]};}}});
process.env.CAMPUS_MEMBERSHIP_ENABLED="true";
const body={op:"directory",campus:"5",search:"DES101",offset:0};
test("Search is bound to campus and account",async()=>{
 const {args,sql}=await api.campus(body,student);
 assert.match(sql,/sponsored_student_listing/);assert.deepEqual(args,[origin,"11","directory",{campus:"5",search:"DES101",offset:0}]);
});
for(const change of [{student:"2"},{campus:"0"},{offset:-1},{offset:1.1},{offset:20001},{search:"x".repeat(101)},{search:null}]){
 test("Reject "+JSON.stringify(change),()=>assert.rejects(api.campus({...body,...change},student),{code:"22023"}));
}
test("Only student can search",()=>assert.rejects(api.campus(body,{role:"tutor",userId:"3"}),{code:"42501"}));
test("Visibility requires explicit boolean",async()=>{
 const b={op:"visibility",listing,visible:false};
 await api.campus(b,student);await api.campus({...b,visible:true},student);
 await assert.rejects(api.campus({...b,visible:"false"},student),{code:"22023"});
});
test("Confirmation uses staff digest, normalized URL and private approval",async()=>{
 const b={op:"confirmTutor",session,id:randomUUID(),intake:randomUUID(),url:"https://Tutoring.School.edu",subject:"Design"};
 const {args,sql}=await api.portal(b);
 assert.match(sql,/sponsored_school_listing/);assert.equal(args[2],createHash("sha256").update(session).digest("hex"));assert.equal(args[3].url,"https://tutoring.school.edu/");
 for(const delta of [{visible:true},{subject:" "},{url:"https://user@school.edu"},{url:"https://school.edu/?secret=value"},{url:"http://school.edu"}])await assert.rejects(api.portal({...b,...delta}),{code:"22023"});
});
