"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {readFileSync}=require("node:fs");
const {join}=require("node:path");
const vm=require("node:vm");
const ts=require("typescript");

const origin="https://pricing.fixture.example";
const api="https://backend.fixture.example";
const env={ADMIN_ALLOWED_ORIGINS:origin,API_URL:api,VERCEL:"1",NODE_ENV:"test"};
function load(file,imports={},extra={}){
  const js=ts.transpileModule(readFileSync(join(__dirname,"../src",file),"utf8"),{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText;
  const exports={};
  vm.runInNewContext(js,{exports,require:id=>imports[id],URL,AbortSignal,Response,process:{env},...extra});
  return exports;
}
const security=load("lib/adminMutationSecurity.js");
const pricing=load("lib/adminPricingForm.mjs");
const settingsResponse=load("lib/adminSettingsResponse.js");
const publicRules=load("lib/marketplacePricing.mjs");
const body={expectedVersion:1,reason:"PLATFORM_CONFIGURATION",minPrivateHourlyRateCents:0,maxPrivateHourlyRateCents:5000,minGroupPriceCents:0,maxGroupPriceCents:1500,maxGroupStudents:25,maxGroupRevenueCents:20000,platformCommissionPercent:27};
const proof="a".repeat(64);
const nextSettings={...Object.fromEntries(Object.entries(body).filter(([k])=>k!=="expectedVersion"&&k!=="reason")),pricingVersion:2,tutorRevenuePercent:73};
function fixture({token="synthetic-admin-session",status=200,returned=nextSettings}={}){
  const calls=[];
  const route=load("app/api/admin/settings/route.js",{
    "next/headers":{cookies:async()=>({get:()=>token?{value:token}:undefined})},
    "next/server":{NextResponse:{json:(value,opts)=>Response.json(value,opts)}},
    "@/lib/adminMutationSecurity":security,"@/lib/adminPricingForm.mjs":pricing,"@/lib/adminSettingsResponse":settingsResponse,
  },{fetch:async(url,options)=>{calls.push({url,options});return Response.json({success:true,settings:returned},{status});}});
  return {route,calls};
}
function request({site=origin,header=proof,payload=body,suffix="",contentType="application/json"}={}){
  return new Request(origin+"/api/admin/settings"+suffix,{method:"PATCH",headers:{Origin:site,"Content-Type":contentType,...(header?{"X-Admin-Step-Up":header}:{})},body:JSON.stringify(payload)});
}
test("pricing proxy denies foreign origin, non-JSON, query, missing proof and unauthenticated request without forwarding",async()=>{
  const f=fixture();
  for(const [input,status] of [
    [request({site:"https://foreign.fixture.example"}),403],[request({contentType:"text/plain"}),415],
    [request({suffix:"?extra=1"}),400],[request({header:null}),403],
    [request({payload:{...body,paidTutoringEnabled:true}}),400]
  ]) assert.equal((await f.route.PATCH(input)).status,status);
  assert.equal(f.calls.length,0);
  const unauth=fixture({token:null});assert.equal((await unauth.route.PATCH(request())).status,401);assert.equal(unauth.calls.length,0);
});
test("pricing proxy forwards exact verified body and one-time confirmation to backend",async()=>{
  const f=fixture();const response=await f.route.PATCH(request());
  assert.equal(response.status,200);assert.equal(response.headers.get("cache-control"),"no-store");
  assert.equal(f.calls.length,1);assert.equal(f.calls[0].url,api+"/api/admin/settings");
  const options=f.calls[0].options;
  assert.equal(options.method,"PATCH");assert.equal(options.cache,"no-store");assert.equal(options.redirect,"error");
  assert.equal(options.headers.Authorization,"Bearer synthetic-admin-session");assert.equal(options.headers["X-Admin-Step-Up"],proof);
  assert.deepEqual(JSON.parse(options.body),body);
  assert.deepEqual((await response.json()).settings,nextSettings);
});
test("pricing proxy rejects mismatched response and preserves conflict status",async()=>{
  const changed=fixture({returned:{...nextSettings,platformCommissionPercent:20}});
  assert.equal((await changed.route.PATCH(request())).status,503);
  const conflict=fixture({status:409});assert.equal((await conflict.route.PATCH(request())).status,409);
  const forbidden=fixture({status:403});assert.equal((await forbidden.route.PATCH(request())).status,403);
});
test("public pricing proxy whitelists data, keeps it uncached and fails closed",async()=>{
  const rules={...nextSettings,currency:"CAD",minGroupCapacity:2,freeTutoringEnabled:true,paidTutoringEnabled:false};
  let result={success:true,pricing:{...rules,updatedBy:"private-marker",tutorTransfersEnabled:false}};
  const calls=[];
  const {GET}=load("app/api/pricing/route.js",{"next/server":{NextResponse:{json:(value,opts)=>Response.json(value,opts)}},"@/lib/marketplacePricing.mjs":publicRules},{
    fetch:async(url,options)=>{calls.push({url,options});return Response.json(result);}
  });
  const ok=await GET();assert.equal(ok.status,200);assert.equal(ok.headers.get("cache-control"),"no-store");
  assert.deepEqual((await ok.json()).pricing,rules);
  assert.equal(calls[0].url,api+"/api/tutors/pricing");assert.equal(calls[0].options.cache,"no-store");
  result={success:true,pricing:{...rules,tutorRevenuePercent:80}};
  assert.equal((await GET()).status,503);
});
