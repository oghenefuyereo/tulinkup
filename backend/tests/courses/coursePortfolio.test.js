"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {portfolioArgs}=require("../../src/services/coursePortfolio");
const user={userId:"9",role:"student"},scope="https://staging.example.com";
const submissionId="108dab50-e885-49bf-8afa-9ab0c150b010";
const version="6d943928-cb08-4627-9324-b20746121cdc";
const save={action:"save",submissionId,version:null,title:" Flyer ",summary:" My design ",url:"https://example.org/work"};
const args=b=>portfolioArgs(user,scope,b);
test("Private save uses the authenticated actor and configured origin",()=>assert.deepEqual(args(save),["9",scope,"save",submissionId,null,"Flyer","My design",save.url,null,null]));
test("Edits require a valid version or creation marker",()=>assert.equal(args({...save,version,url:null})[4],version));
test("Administrators denied",()=>assert.throws(()=>portfolioArgs({...user,role:"admin"},scope,save)));
test("Tutor learning account can save",()=>assert.equal(portfolioArgs({...user,role:"tutor"},scope,save)[0],"9"));
for(const action of ["saved","available"])test(action+" pagination",()=>assert.equal(args({action,offset:10})[9],10));
for(const action of ["withdraw","remove"])test(action+" binds version",()=>assert.equal(args({action,submissionId,version})[4],version));
for(const audience of ["community","followers"])test("Share with "+audience,()=>assert.equal(args({action:"share",submissionId,version,audience})[8],audience));
for(const extra of [{title:" "},{summary:""},{summary:"x".repeat(1501)},{submissionId:"bad"},{version:5},{feedback:"x"},{actorId:"3"},{scope},{audience:"community"},{fileKey:"x"},{url:"http://example.org"},{url:"https://127.0.0.1"},{url:"https://user@example.com"},{url:"javascript:alert(1)"},{url:"https://example.org/?token=hidden"},{url:"https://example.org/storage/v1/object/sign/test"},{url:"https://example.org/meetings/invite#token=hidden"}]){
  test("Reject "+JSON.stringify(extra).slice(0,65),()=>assert.throws(()=>args({...save,...extra}),{status:400}));
}
for(const body of [{action:"saved",offset:-1},{action:"available",offset:1.5},{action:"saved",offset:0,userId:"8"},{action:"share",submissionId,version,audience:"public"},{action:"share",submissionId,version:null,audience:"followers"},{action:"share",submissionId,version,audience:"followers",title:"bypass"},{action:"remove",submissionId},{action:"publish"}]){
 test("Reject invalid "+JSON.stringify(body),()=>assert.throws(()=>args(body),{status:400}));
}
