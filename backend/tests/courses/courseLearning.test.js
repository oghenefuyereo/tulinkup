"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {randomUUID}=require("node:crypto");
const {createCourseContentService}=require("../../src/services/courseContentService");
const {createCourseRoutes}=require("../../src/routes/courseRoutes");
const c=randomUUID(),l=randomUUID(),m=randomUUID();
const learner={role:"student",userId:"9007199254740995"},owner={role:"tutor",userId:"5"};
const scope="https://staging.example.test";
const publish={revision:3,contentRevision:6,publish:true};
function setup(result={enrolled:true},code){
  const calls=[],signed=[];
  const database={query:async q=>{
    calls.push(q);
    if(code)throw Object.assign(new Error("private"),{code});
    return {rowCount:1,rows:[{result}]};
  }};
  const storage={getBucket:async()=>({data:{public:false}}),from:()=>({createSignedUrl:async(...args)=>{
    signed.push(args);return {data:{signedUrl:"https://storage.example.test/temporary"}};
  }})};
  const muxFactory=()=>({createPlaybackAccess:id=>{signed.push(id);return {playbackUrl:"https://stream.mux.com/signed"};}});
  return {calls,signed,s:createCourseContentService({database,scope,storage,muxFactory})};
}
test("Publication passes both revisions, actor and server scope",async()=>{
  const {s,calls}=setup();
  await s.publication(owner,c,publish);
  await s.publication(owner,c,{...publish,publish:false});
  assert.deepEqual(calls[0].values,["5",c,3,6,true,scope]);
  assert.deepEqual(calls[1].values,["5",c,3,6,false,scope]);
});
test("Client cannot choose owner, price, scope or bypass version checks",()=>{
  const {s,calls}=setup();
  for(const patch of [{price:0},{tutorId:"1"},{scope:"x"},{revision:0},{contentRevision:null},{publish:"true"}]){
    assert.throws(()=>s.publication(owner,c,{...publish,...patch}),{status:400});
  }
  assert.throws(()=>s.publication(learner,c,publish),{status:403});
  assert.equal(calls.length,0);
});
test("Readers can discover, search and list only their own learning",async()=>{
  const {s,calls}=setup();
  await s.catalog(learner);
  await s.catalog(learner,{view:"learning",q:"  O'Neil ",level:"all",offset:"12"});
  assert.deepEqual(calls[0].values,[learner.userId,scope,"discover","","",0]);
  assert.deepEqual(calls[1].values,[learner.userId,scope,"learning","O'Neil","all",12]);
  assert.ok(!calls[1].text.includes("O'Neil"));
});
test("Catalog rejects malformed filters, identifiers and invalid actors",()=>{
  const {s,calls}=setup();
  for(const q of [{q:"x".repeat(101)},{q:["x"]},{view:"private"},{offset:"-1"},{offset:"100001"},{level:"bad"},{learnerId:4}]){
    assert.throws(()=>s.catalog(owner,q),{status:400});
  }
  assert.throws(()=>s.catalog(learner,{view:"teaching"}),{status:403});
  assert.throws(()=>s.catalog({role:"admin",userId:1}),{status:403});
  assert.equal(calls.length,0);
});
test("Enrolment binds to the session and ignores no unexpected payload keys",async()=>{
  const {s,calls}=setup();
  for(const value of [{userId:1},{scope},{payment:true},null])assert.throws(()=>s.enrol(learner,c,value),{status:400});
  await s.enrol(learner,c,{});
  assert.deepEqual(calls[0].values,[learner.userId,c,scope]);
  assert.match(calls[0].text,/public.course_enrol\(/);
});
test("Overview, resume and selected lesson use dedicated RPCs",async()=>{
  const {s,calls}=setup();
  await s.overview(learner,c);await s.study(learner,c,{});await s.study(learner,c,{lessonId:l});
  assert.deepEqual(calls.map(x=>x.values),[[learner.userId,c,scope],[learner.userId,c,null,scope],[learner.userId,c,l,scope]]);
  assert.throws(()=>s.study(learner,c,{lessonId:"bad"}),{status:400});
  assert.throws(()=>s.study(learner,c,{learnerId:1}),{status:400});
});
test("Readiness and version errors are safe for display",async()=>{
  for(const [code,status] of [["P0422",422],["P0409",409],["42501",403],["P0404",404]]){
    const {s}=setup({},code);
    await assert.rejects(s.publication(owner,c,publish),e=>e.status===status&&!e.message.includes("private"));
  }
});
test("Denied study media requests never sign files",async()=>{
  const {s,signed}=setup({},"42501");
  await assert.rejects(s.studyMedia(learner,c,l,m),{status:403});
  assert.deepEqual(signed,[]);
});
test("Study video uses learner RPC before issuing playback",async()=>{
  const {s,calls,signed}=setup({kind:"video",playbackId:"playback"});
  const result=await s.studyMedia(learner,c,l,m);
  assert.equal(result.kind,"video");assert.deepEqual(signed,["playback"]);
  assert.match(calls[0].text,/course_study_media/);
  assert.deepEqual(calls[0].values,[learner.userId,c,l,m,scope]);
});
test("Learner PDF is private, temporary and bound to the requested lesson",async()=>{
  const path=[c,l,m].join("/")+".pdf";
  const {s,signed}=setup({kind:"pdf",objectKey:path});
  assert.equal((await s.studyMedia(learner,c,l,m)).kind,"pdf");
  await assert.rejects(s.studyMedia(learner,c,randomUUID(),m),{status:503});
  assert.deepEqual(signed,[[path,120,{download:true}]]);
});
test("Learning routes run after auth and rate limiter",()=>{
  const routes=[],protect=()=>{},limiter=()=>{};
  const router={use:f=>routes.push(f),get:p=>routes.push("GET "+p),post:p=>routes.push("POST "+p),patch:p=>routes.push("PATCH "+p)};
  createCourseRoutes({router,protect,limiter,content:{},rawPdf:()=>{},service:{}});
  assert.equal(routes[1],protect);assert.equal(routes[2],limiter);
  for(const route of ["GET /catalog","GET /:courseId/overview","POST /:courseId/publication","POST /:courseId/enrol","POST /:courseId/study","GET /:courseId/study/:lessonId/media/:mediaId"])assert.ok(routes.includes(route));
});
