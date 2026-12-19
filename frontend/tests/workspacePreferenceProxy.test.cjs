"use strict";
const {test}=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),vm=require("node:vm"),ts=require("typescript");
const {NextResponse}=require("next/server");
const read=file=>fs.readFileSync(path.join(__dirname,"../src",file),"utf8");
const compile=source=>ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
const base="https://staging.example/api/auth/workspace-mode";
async function setup({token="opaque",status=200,mode="professional"}={}) {
 const modes=await import("../src/lib/accountModes.mjs");
 const security={};
 vm.runInNewContext(compile(read("lib/authMutationSecurity.js")),{exports:security,URL,process:{env:{APP_ORIGIN:"https://staging.example"}}});
 const exports={},calls=[];
 vm.runInNewContext(compile(read("app/api/auth/workspace-mode/route.js")),{exports,URL,Buffer,AbortSignal,process:{env:{API_URL:"https://backend.example"}},fetch:async(url,options)=>{
  calls.push({url,options});return Response.json({success:true,mode},{status});
 },require(id) {
  if(id==="next/server")return {NextResponse};
  if(id==="next/headers")return {cookies:async()=>({get:()=>token?{value:token}:undefined})};
  if(id==="@/lib/accountModes.mjs")return modes;
  if(id==="@/lib/authMutationSecurity")return security;
  throw Error(id);
 }});
 return {...exports,calls};
}
function request(body,origin="https://staging.example",url=base) {return new Request(url,{method:"PUT",headers:{"Origin":origin,"Content-Type":"application/json"},body:JSON.stringify(body)});}
test("workspace preference sends only mode and authenticated cookie to fixed backend endpoint",async()=>{
 const {PUT,calls}=await setup();
 const result=await PUT(request({mode:"professional"}));
 assert.equal(result.status,200);
 assert.equal(result.headers.get("cache-control"),"private, no-store");
 assert.equal(calls[0].url,"https://backend.example/api/auth/workspace-mode");
 assert.equal(calls[0].options.headers.Authorization,"Bearer opaque");
 assert.deepEqual(JSON.parse(calls[0].options.body),{mode:"professional"});
 assert.equal(calls[0].options.redirect,"error");
});
test("workspace preference rejects cross-origin, missing session and forged identity",async()=>{
 for(const [opts,body,origin,url,status] of [
  [{},{mode:"professional"},"https://other.example",base,403],
  [{token:null},{mode:"professional"},undefined,base,401],
  [{},{mode:"admin"},undefined,base,400],
  [{},{mode:"professional",userId:"2"},undefined,base,400],
  [{},{mode:"professional"},undefined,base+"?userId=2",400],
  [{},{mode:"x".repeat(1000)},undefined,base,413]
 ]){
  const {PUT,calls}=await setup(opts);
  assert.equal((await PUT(request(body,origin,url))).status,status);assert.equal(calls.length,0);
 }
});
test("workspace preference fails closed for upstream denial or different mode",async()=>{
 const denied=await setup({status:403});
 assert.equal((await denied.PUT(request({mode:"professional"}))).status,403);
 const mismatch=await setup({mode:"learner"});
 assert.equal((await mismatch.PUT(request({mode:"professional"}))).status,502);
});
