"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {createCourseDraftService,mapCourseError}=require("../../src/services/courseDraftService");
const {createCourseRoutes,createCourseRateLimiter}=require("../../src/routes/courseRoutes");

const tutor={userId:"9223372036854775806",role:"tutor"},student={userId:2,role:"student"};
const courseId="aa7a54a5-92d2-4bd5-bf90-eaf4beecddb1";
const info={title:"  Design basics ",subject:"Design",description:"Learn by doing.",format:"self_paced",level:"all"};
function setup(result={successFixture:true}) {
  const calls=[];
  const db={query:async query=>{calls.push(query);return {rowCount:1,rows:[{result}]};}};
  return {service:createCourseDraftService({database:db}),calls};
}
test("workspace lists current authenticated account with bounded defaults",async()=>{
  const {service,calls}=setup();
  await service.workspace(student);
  assert.deepEqual(calls[0].values,["2","draft",12,0]);
  assert.match(calls[0].text,/public\.course_workspace\(/);
});
test("supports all three formats without activity or separate instructor checks",async()=>{
  const {service,calls}=setup();
  for(const format of ["self_paced","live","hybrid"])await service.create(tutor,{...info,format,courseId});
  assert.deepEqual(calls.map(c=>c.values[6]),["self_paced","live","hybrid"]);
  assert.deepEqual(calls[0].values,[tutor.userId,courseId,0,"Design basics",info.description,info.subject,info.format,info.level]);
});
test("students cannot mutate drafts; administrators cannot access workspace",()=>{
  const {service,calls}=setup();
  assert.throws(()=>service.create(student,{...info,courseId}),{status:403});
  assert.throws(()=>service.workspace({role:"admin",userId:1}),{status:403});
  assert.throws(()=>service.workspace({role:"instructor",userId:1}),{status:403});
  assert.throws(()=>service.workspace({role:"tutor",userId:Number.MAX_SAFE_INTEGER+1}),{status:403});
  assert.equal(calls.length,0);
});
test("rejects ownership injection, publishing, pricing and unexpected fields",()=>{
  const {service,calls}=setup();
  for(const extra of [{tutorId:"5"},{actorId:"2"},{status:"published"},{price:0},{isApproved:true}]){
    assert.throws(()=>service.create(tutor,{...info,...extra,courseId}),{status:400});
  }
  assert.throws(()=>service.setStatus(tutor,courseId,{revision:1,status:"published"}),{status:400});
  assert.equal(calls.length,0);
});
test("rejects invalid input and unbounded listings",()=>{
  const {service,calls}=setup();
  for(const change of [{title:" "},{description:"x".repeat(2001)},{subject:""},{format:"bootcamp_only"},{level:"fake"},{title:"abc\0xyz"},{courseId:"../../admin"}]){
    assert.throws(()=>service.create(tutor,{...info,courseId,...change}),{status:400});
  }
  for(const query of [{limit:"31"},{limit:["1","2"]},{offset:"100001"},{foo:"x"},{status:"published"}]){
    assert.throws(()=>service.workspace(tutor,query),{status:400});
  }
  assert.throws(()=>service.update(tutor,courseId,{...info,revision:0}),{status:400});
  assert.equal(calls.length,0);
});
test("uses revision and authenticated owner for update/archive/restore",async()=>{
  const {service,calls}=setup();
  await service.update(tutor,courseId,{...info,revision:7});
  await service.setStatus(tutor,courseId,{revision:8,status:"archived"});
  await service.setStatus(tutor,courseId,{revision:9,status:"draft"});
  assert.deepEqual(calls[0].values.slice(0,3),[tutor.userId,courseId,7]);
  assert.deepEqual(calls[1].values,[tutor.userId,courseId,8,"archived"]);
  assert.deepEqual(calls[2].values,[tutor.userId,courseId,9,"draft"]);
});
test("maps database errors without leaking raw SQL details",async()=>{
  for(const [code,status] of [["42501",403],["P0404",404],["P0409",409],["22023",400],["23505",503]]){
    const service=createCourseDraftService({database:{query:async()=>{throw Object.assign(new Error("PRIVATE SQL"),{code});}}});
    await assert.rejects(service.workspace(tutor),e=>e.status===status&&!e.message.includes("PRIVATE"));
  }
  assert.equal(mapCourseError({code:"toString"}).status,503);
});
test("invalid or empty DB result fails closed",async()=>{
  const service=createCourseDraftService({database:{query:async()=>({rowCount:0,rows:[]})}});
  await assert.rejects(service.workspace(tutor),{status:503});
});
test("disabled feature is 404 before authentication and only four routes are exposed",()=>{
  const handlers={},middleware=[];
  const router={use:fn=>middleware.push(fn),get:(p,fn)=>handlers["GET "+p]=fn,post:(p,fn)=>handlers["POST "+p]=fn,patch:(p,fn)=>handlers["PATCH "+p]=fn};
  const protect=()=>assert.fail("disabled feature must not reach authentication");
  createCourseRoutes({router,service:{},protect,enabled:()=>false,limiter:()=>{}});
  const res={set(){},status(s){this.code=s;return this;},json(d){this.data=d;}};
  middleware[0]({},res,()=>assert.fail("disabled"));
  assert.equal(res.code,404);
  assert.equal(middleware[1],protect);
  assert.deepEqual(Object.keys(handlers),["GET /","POST /","PATCH /:courseId","PATCH /:courseId/status"]);
});
test("course limiter bounds writes independently from reads and resets",()=>{
  let now=0;const limiter=createCourseRateLimiter({now:()=>now});
  const req={user:tutor,method:"POST"};
  const res={set(){},status(s){this.code=s;return this;},json(){}};
  for(let i=0;i<20;i++)limiter(req,res,()=>{});
  limiter(req,res,()=>assert.fail("must rate limit"));assert.equal(res.code,429);
  req.method="GET";limiter(req,res,()=>{res.code=200;});assert.equal(res.code,200);
  now=60000;req.method="POST";limiter(req,res,()=>{res.code=200;});assert.equal(res.code,200);
});
