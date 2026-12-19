"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const vm=require("node:vm");
const ts=require("typescript");
const {NextResponse}=require("next/server");
const base="https://frontend.example/api/profile/student/learning-history";
const source=fs.readFileSync(path.join(__dirname,"../src/app/api/profile/student/learning-history/route.js"),"utf8");
const compiled=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
async function setup({missing=false,role="student",authStatus=200,upstreamStatus=200,wrongOwner=false,invalid=false}={}){
 const history=await import("../src/lib/learningHistory.mjs");
 const calls=[],exports={};
 vm.runInNewContext(compiled,{exports,URL,AbortSignal,process:{env:{API_URL:"https://backend.example"}},fetch:async(url,options)=>{
  calls.push({url,options});
  if(url.endsWith("/api/bookings")) return Response.json({success:true,bookings:invalid?null:[{id:"1",studentId:wrongOwner?"8":"7",studentNote:"secret",status:"completed"}]},{status:upstreamStatus});
  if(url.endsWith("/api/group-classes/my-enrollments")) return Response.json({success:true,enrollments:[{id:"1",enrollment_id:"3",status:"completed",enrollment_status:"attended",payment_status:"secret"}]},{status:upstreamStatus});
  throw Error("Unexpected request");
 },require(id){
  if(id==="next/server")return {NextResponse};
  if(id==="next/headers")return {cookies:async()=>({get:()=>missing?undefined:{value:"token"}})};
  if(id==="@/lib/session")return {fetchSessionUser:async token=>{assert.equal(token,"token");return Response.json({user:{id:"7",role}},{status:authStatus});}};
  if(id==="@/lib/learningHistory.mjs")return history;
  throw Error("Unexpected import "+id);
 }});
 return {...exports,calls};
}
test("private session history requires a signed-in student and an allowed kind",async()=>{
 for(const [options,kind,status] of [[{missing:true},"tutoring",401],[{role:"tutor"},"group",403],[{role:"admin"},"group",403],[{authStatus:401},"tutoring",401],[{},"tutoring&studentId=9",400],[{},"other",400],[{},"group&kind=group",400]]){
  const {GET,calls}=await setup(options);
  const response=await GET(new Request(base+"?kind="+kind));
  assert.equal(response.status,status);
  assert.equal(response.headers.get("cache-control"),"private, no-store");
  assert.equal(calls.length,0);
 }
});
test("session history only calls fixed protected endpoints and returns minimal records",async()=>{
 for(const [kind,path,secret] of [["tutoring","/api/bookings","studentNote"],["group","/api/group-classes/my-enrollments","payment_status"]]){
  const {GET,calls}=await setup();
  const response=await GET(new Request(base+"?kind="+kind));
  assert.equal(response.status,200);
  assert.equal(response.headers.get("cache-control"),"private, no-store");
  assert.equal(calls[0].url,"https://backend.example"+path);
  assert.equal(calls[0].options.headers.Authorization,"Bearer token");
  assert.equal(calls[0].options.cache,"no-store");
  assert.equal(calls[0].options.redirect,"error");
  const data=await response.json();
  assert.equal(data.items[0].completed,true);
  assert.equal(data.items[0][secret],undefined);
 }
});
test("wrong booking owner, malformed upstream response and outages fail without leaking records",async()=>{
 for(const options of [{wrongOwner:true},{invalid:true},{upstreamStatus:500}]){
  const {GET}=await setup(options);
  const response=await GET(new Request(base+"?kind=tutoring"));
  assert.equal(response.status,503);
  assert.equal((await response.json()).items,undefined);
 }
});
