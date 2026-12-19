"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const vm=require("node:vm");
const ts=require("typescript");
const {NextResponse}=require("next/server");
const src=path.join(__dirname,"../src");
const compile=file=>ts.transpileModule(fs.readFileSync(path.join(src,file),"utf8"),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
const base="https://stage.example/api/platform-announcements";
function setup({token="test-token",trusted=true,upstreamStatus=200}={}){
 const exports={},calls=[];
 vm.runInNewContext(compile("app/api/platform-announcements/route.js"),{exports,URL,AbortSignal,TextDecoder,process:{env:{API_URL:"https://backend.example"}},fetch:async(url,opts)=>{
  calls.push({url:String(url),opts});return Response.json({success:upstreamStatus===200,items:[],message:"private raw error"},{status:upstreamStatus});
 },require(id){
  if(id==="next/server")return {NextResponse};
  if(id==="next/headers")return {cookies:async()=>({get:()=>token?{value:token}:undefined})};
  if(id==="@/lib/announcementForm.mjs"){const helper={};vm.runInNewContext(compile("lib/announcementForm.mjs"),{exports:helper,URL});return helper;}
  if(id==="@/lib/adminMutationSecurity")return {isTrustedAdminOrigin:()=>trusted};
  throw Error("Unexpected dependency "+id);
 }});
 return {...exports,calls};
}
const post=(body={action:"list",offset:0})=>new Request(base,{method:"POST",body:JSON.stringify(body),headers:{"Content-Type":"application/json"}});
test("announcement read is public or authenticated, fixed destination, and never cached",async()=>{
 for(const token of ["test-token",null]){
  const {GET,calls}=setup({token});
  const r=await GET(new Request(base+"?offset=20"));
  assert.equal(r.status,200);assert.equal(r.headers.get("cache-control"),"private, no-store");
  assert.equal(calls[0].url,"https://backend.example/api/platform-announcements?offset=20");
  assert.equal(calls[0].opts.headers.Authorization,token?"Bearer "+token:undefined);
  assert.equal(calls[0].opts.redirect,"error");
  assert.equal((await GET(new Request(base+"?audience=tutor"))).status,400);
  assert.equal((await GET(new Request(base+"?offset=2&offset=3"))).status,400);
  assert.equal(calls.length,1);
 }
});
test("admin announcement mutation requires trusted origin, auth and bounded JSON",async()=>{
 for(const [opts,status] of [[{trusted:false},403],[{token:null},401]]){
  const {POST,calls}=setup(opts);
  assert.equal((await POST(post())).status,status);assert.equal(calls.length,0);
 }
 const {POST,calls}=setup();
 assert.equal((await POST(post({body:"x".repeat(17000)}))).status,400);
 assert.equal(calls.length,0);
 assert.equal((await POST(post())).status,200);
 assert.equal(calls[0].url,"https://backend.example/api/platform-announcements/admin");
 assert.equal(calls[0].opts.headers.Authorization,"Bearer test-token");
});
test("upstream denial returns safe error and private no-store",async()=>{
 const {POST}=setup({upstreamStatus:403});
 const r=await POST(post());assert.equal(r.status,403);
 assert.equal(r.headers.get("cache-control"),"private, no-store");
 assert.equal((await r.json()).message,"Access denied.");
});

const form={action:"create",id:"8327a98d-4cce-44b6-94d9-5c031cb6011b",title:"Introducing TuLinkUp Courses — Learn for Free",body:"Explore free courses and earn certificates.",audience:"everyone",image_url:null,action_url:"/courses",action_label:null,starts_at:"2026-12-18T18:00:00.000Z",ends_at:null,published:true,pinned:true,notify:true};
test("proxy fills a missing optional label before forwarding the announcement",async()=>{
 const {POST,calls}=setup();
 const response=await POST(post(form));assert.equal(response.status,200);
 const forwarded=JSON.parse(calls[0].opts.body);
 assert.equal(forwarded.action_label,"Learn more");
 assert.equal(forwarded.action_url,"/courses");
 // Verify the actual existing backend parser accepts the request.
 const {parse}=require("../../backend/src/services/platformAnnouncements");
 assert.equal(parse(forwarded).data.action_label,"Learn more");
});
test("proxy returns precise validation errors without forwarding invalid announcements",async()=>{
 for(const [changes,expected] of [[{action_url:"javascript:alert(1)"},/Destination/],[{action_url:null,action_label:"Go"},/destination/],[{ends_at:"2026-12-17T18:00:00.000Z"},/Expiration/],[{title:" "},/Title/]]){
  const {POST,calls}=setup();const response=await POST(post({...form,...changes}));
  assert.equal(response.status,400);assert.match((await response.json()).message,expected);assert.equal(calls.length,0);
 }
});
