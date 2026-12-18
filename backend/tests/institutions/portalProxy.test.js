"use strict";
const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path");
const code=fs.readFileSync(path.join(__dirname,"../../../frontend/src/app/api/institutions/[operation]/route.js"),"utf8").replace(/^import .*$/gm,"").replace(/^export /gm,"");
function mock(session,trusted=true){
 const calls=[],cookies=[];
 const POST=Function("NextResponse","cookies","isSameOriginAuthRequest","isJsonAuthRequest","isTrustedAdminOrigin","fetch","process",code+"\nreturn POST;")(
  {json:(body,options)=>({body,...options,cookies:{set:(...args)=>cookies.push(args)}})},
  async()=>({get:k=>k==="institution_portal"&&session?{value:session}:undefined}),()=>trusted,()=>true,()=>trusted,
  async(url,opts)=>{const b=JSON.parse(opts.body);calls.push(b);return Response.json(b.op==="factor"?{success:true,session:"a".repeat(64)}:{success:true});},
  {env:{NODE_ENV:"production"}});
 return {calls,cookies,send:body=>POST(new Request("https://site.invalid/api/institutions/portal",{method:"POST",body:JSON.stringify(body)}),{params:{operation:"portal"}})};
}
test("Session exchanged into a restricted cookie",async()=>{
 const m=mock(),r=await m.send({op:"factor",remember:false,code:"123456",ticket:"b".repeat(64)});
 assert.deepEqual(r.body,{success:true});assert.equal(m.cookies[0][0],"institution_portal");
 assert.deepEqual(m.cookies[0][2],{httpOnly:true,secure:true,sameSite:"strict",path:"/api/institutions/portal",maxAge:3600});
});
test("Unsigned portal request denied",async()=>assert.equal((await mock().send({op:"overview"})).status,401));
test("Cross-site portal request denied",async()=>assert.equal((await mock("session",false).send({op:"overview"})).status,403));
test("Client session override denied",async()=>assert.equal((await mock("session").send({op:"overview",session:"other"})).status,400));
test("Sign out clears portal cookie",async()=>{
 const m=mock("session");await m.send({op:"logout"});assert.equal(m.calls[0].session,"session");assert.equal(m.cookies[0][2].maxAge,0);
});
test("Legacy exchange blocked",async()=>assert.equal((await mock().send({op:"exchange"})).status,403));
test("Remembered MFA session has seven day cookie",async()=>{
 const m=mock();await m.send({op:"factor",remember:true,code:"123456",ticket:"b".repeat(64)});
 assert.equal(m.cookies[0][2].maxAge,604800);
});
test("First factor has no session cookie",async()=>{
 const m=mock();await m.send({op:"password"});assert.equal(m.cookies.length,0);
});
