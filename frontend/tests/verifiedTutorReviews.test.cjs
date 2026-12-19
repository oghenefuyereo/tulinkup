"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const fs=require("node:fs"),vm=require("node:vm"),path=require("node:path"),ts=require("typescript");
const root=path.join(__dirname,"../src");
const origin="https://tulinkup.example";
function setup({missing=false,admin=true}={}){
 const calls=[];
 function load(file){
  const exports={};
  const js=ts.transpileModule(fs.readFileSync(path.join(root,file),"utf8"),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  vm.runInNewContext(js,{exports,URL,Response,Request,TextDecoder,AbortSignal,console,process:{env:{API_URL:"https://backend.example",APP_ORIGIN:origin,ADMIN_ALLOWED_ORIGINS:admin?origin:"https://other.example",VERCEL:"1"}},
   async fetch(url,opts){calls.push([String(url),opts]);return Response.json({success:true,reviews:[]});},
   require(id){
    if(id==="next/server")return {NextResponse:{json:(...args)=>Response.json(...args)}};
    if(id==="next/headers")return {cookies:async()=>({get:()=>missing?undefined:{value:"session"}})};
    if(id.startsWith("@/lib/"))return load(id.slice(2)+".js");
    throw Error("Unexpected dependency "+id);
   }
  });
  return exports;
 }
 return {calls,...load("app/api/reviews/[[...segments]]/route.js")};
}
const params=(segments)=>({params:Promise.resolve({segments})});
const post=(body,from=origin)=>new Request(origin+"/api/reviews",{method:"POST",headers:{"Content-Type":"application/json",origin:from},body:JSON.stringify(body)});
test("public review proxy forwards only the intended public endpoint",async()=>{
 const {GET,calls}=setup({missing:true});
 const res=await GET(new Request(origin+"/api/reviews/tutor/2?offset=20"),params(["tutor","2"]));
 assert.equal(res.status,200);assert.equal(calls[0][0],"https://backend.example/api/reviews/tutor/2?offset=20");assert.equal(calls[0][1].headers.Authorization,undefined);
 assert.equal((await GET(new Request(origin+"/api/reviews/tutor/x"),params(["tutor","x"]))).status,400);
 assert.equal(calls.length,1);
});
test("review mutations require same-origin JSON and logged-in user",async()=>{
 const {POST,calls}=setup();
 const body={action:"save",sessionType:"one_on_one",sessionId:"1",rating:5,comment:"Great tutor"};
 assert.equal((await POST(post(body,"https://evil.example"),params([]))).status,403);
 assert.equal(calls.length,0);
 assert.equal((await POST(post(body),params([]))).status,200);
 assert.equal(calls[0][1].headers.Authorization,"Bearer session");
 assert.deepEqual(JSON.parse(calls[0][1].body),body);
 assert.equal((await setup({missing:true}).POST(post(body),params([]))).status,401);
});
test("admin review actions also require the configured trusted admin origin",async()=>{
 const {POST,calls}=setup({admin:false});
 assert.equal((await POST(post({action:"hide",reviewId:"1",text:"Abuse"}),params([]))).status,403);
 assert.equal(calls.length,0);
});
