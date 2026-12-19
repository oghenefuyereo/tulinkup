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

function sessionForm(rating,comment="",existing=null){
 const states=[true,true,existing,rating,comment,false,"",false];
 let index=0;
 const requests=[],exports={};
 const source=fs.readFileSync(path.join(root,"components/reviews/SessionReview.js"),"utf8");
 const js=ts.transpileModule(source,{fileName:"SessionReview.jsx",compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022}}).outputText;
 vm.runInNewContext(js,{exports,require(id){
  if(id==="react")return {useState:()=>[states[index++],()=>{}]};
  if(id==="react/jsx-runtime")return require(id);
  if(id==="./reviewApi")return {reviewAction:async body=>{requests.push(body);return {eligible:true,review:{rating:body.rating,comment:body.comment}};}};
  throw Error("Unexpected dependency "+id);
 }});
 const tree=exports.default({sessionType:"one_on_one",sessionId:"7"});
 const find=(node,match)=>{
  if(Array.isArray(node))return node.map(child=>find(child,match)).find(Boolean);
  if(!node||typeof node!=="object")return undefined;
  return match(node)?node:find(node.props?.children,match);
 };
 return {tree,requests,field:find(tree,node=>node.type==="textarea"),form:find(tree,node=>node.type==="form"),submit:find(tree,node=>node.type==="button"&&node.props.type==="submit")};
}
test("rating-only form requires stars but not written feedback",async()=>{
 const empty=sessionForm(0);
 assert.equal(empty.submit.props.disabled,true);
 await empty.form.props.onSubmit({preventDefault(){}});
 assert.equal(empty.requests.length,0);
 const selected=sessionForm(4);
 assert.equal(selected.submit.props.disabled,false);
 assert.equal(selected.field.props.required,undefined);
 assert.equal(selected.submit.props.children,"Submit rating");
 await selected.form.props.onSubmit({preventDefault(){}});
 assert.deepEqual(JSON.parse(JSON.stringify(selected.requests[0])),{action:"save",sessionType:"one_on_one",sessionId:"7",rating:4,comment:""});
});
test("existing rating can be updated with optional written feedback",async()=>{
 const form=sessionForm(5,"Later feedback",{rating:4,comment:""});
 assert.equal(form.submit.props.disabled,false);
 assert.equal(form.submit.props.children,"Save changes");
 await form.form.props.onSubmit({preventDefault(){}});
 assert.equal(form.requests[0].comment,"Later feedback");
});
