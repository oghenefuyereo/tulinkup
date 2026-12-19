"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {createContentSharing,validate,id,canonical,postEnabled}=require("../src/services/contentSharing");
const uuid="12345678-1234-4234-8234-123456789abc";
const env={STUDENT_COMMUNITY_ENABLED:"true",COMMUNITY_POSTS_ENABLED:"true",COURSES_ENABLED:"true"};
test("closed target allowlist excludes announcements, reviews and private data",()=>{
 for(const kind of ["announcement","review","meeting","assignment","grade","history","campus_resource","availability","portfolio"])assert.equal(id(kind,uuid),false);
 assert.equal(id("post","9223372036854775807"),true);
 for(const value of ["0","01","9223372036854775808",1,"1/2"])assert.equal(id("post",value),false);
 for(const kind of ["company","preview"])assert.throws(()=>validate({action:"repost",kind,id:uuid,thoughts:""}),{code:"22023"});
});
test("request validation rejects oversize text and client-owned identity/scope",()=>{
 const good={action:"repost",kind:"job",id:uuid,thoughts:"Learn"};
 assert.deepEqual(validate(good),{action:"repost",kind:"job",id:uuid,data:{thoughts:"Learn"}});
 for(const extra of [{actor:"1"},{scope:"https://other.invalid"},{path:"https://evil.invalid"},{thoughts:"a".repeat(1001)},{thoughts:"\0"}])assert.throws(()=>validate({...good,...extra}),{code:"22023"});
 assert.throws(()=>validate({action:"feed",offset:-1}),{code:"22023"});
 assert.throws(()=>validate({action:"intent",kind:"job",id:uuid,channel:"unverified"}),{code:"22023"});
 assert.throws(()=>validate({action:"report",repostId:uuid,reason:" "}),{code:"22023"});
});
test("canonical tutor slug follows existing public routing",()=>{
 assert.equal(canonical({kind:"tutor",id:"9",title:"Éva Tutor"}).path,"/tutors/eva-tutor-9");
});
test("feature flags deny disabled post/video and course even with existing references",()=>{
 assert.equal(postEnabled({kind:"post",postType:"text"},env),true);
 assert.equal(postEnabled({kind:"post",postType:"video"},env),false);
 assert.equal(postEnabled({kind:"course"},{}),false);
 assert.equal(postEnabled({kind:"post",postType:"text"},{COMMUNITY_POSTS_ENABLED:"true"}),false);
});
test("backend uses actual actor and scope, anonymous can resolve public link only",async()=>{
 const calls=[],db={query:async(...args)=>{calls.push(args);return {rows:[{result:{target:{kind:"tutor",id:"9",title:"Tutor"}}}]};}};
 const service=createContentSharing({db,scope:"https://stage.invalid",env});
 await service.execute(null,{action:"target",kind:"tutor",id:"9"});
 assert.deepEqual(calls[0][1],["https://stage.invalid",null,"target","tutor","9","{}"]);
 await assert.rejects(()=>service.execute(null,{action:"repost",kind:"tutor",id:"9",thoughts:""}),{code:"42501"});
 await service.execute({role:"student",userId:"12"},{action:"repost",kind:"tutor",id:"9",thoughts:""});
 assert.equal(calls[1][1][1],"12");
});
test("admin moderation requires super admin and passes MFA session proof",async()=>{
 let args;
 const service=createContentSharing({db:{query:async(...a)=>{args=a;return {rows:[{result:{saved:true}}]};}},scope:"https://stage.invalid",env});
 const b={action:"hide",id:uuid,note:"Policy violation"};
 await assert.rejects(()=>service.admin({role:"student"},b),{code:"42501"});
 await service.admin({role:"admin",adminAccess:{tier:"super_admin"},userId:"7",sessionVersion:3,sessionDigest:"proof"},b);
 assert.deepEqual(args[1],["https://stage.invalid","7",3,"proof","hide",JSON.stringify({id:uuid,note:"Policy violation"})]);
});
