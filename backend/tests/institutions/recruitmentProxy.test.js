"use strict";
const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path");
const code=fs.readFileSync(path.join(__dirname,"../../../frontend/src/app/api/recruitment/[mode]/route.js"),"utf8").replace(/^import .*$/gm,"").replace(/^export /gm,"");
function mock(session,trusted=true){
 const calls=[],cookies=[];
 const POST=Function("NextResponse","cookies","isSameOriginAuthRequest","isJsonAuthRequest","isTrustedAdminOrigin","fetch","process",code+"\nreturn POST;")(
  {json:(body,options)=>({body,...options,cookies:{set:(...args)=>cookies.push(args)}})},
  async()=>({get:k=>k==="employer_session"&&session?{value:session}:undefined}),()=>trusted,()=>true,()=>trusted,
  async(url,opts)=>{const b=JSON.parse(opts.body);calls.push(b);return Response.json(["exchange","password","setPassword"].includes(b.op)?{success:true,session:"a".repeat(64)}:{success:true});},
  {env:{NODE_ENV:"production"}});
 return {calls,cookies,send:body=>POST(new Request("https://site.invalid/api/recruitment/employer",{method:"POST",body:JSON.stringify(body)}),{params:{mode:"employer"}})};
}
test("Private employer cookie",async()=>{
 const m=mock(),r=await m.send({op:"exchange",token:"b".repeat(64)});
 assert.deepEqual(r.body,{success:true});assert.equal(m.cookies[0][0],"employer_session");
 assert.deepEqual(m.cookies[0][2],{httpOnly:true,secure:true,sameSite:"strict",path:"/api/recruitment/employer",maxAge:3600});
});
test("Reject browser supplied employer session",async()=>assert.equal((await mock().send({op:"account",session:"fake"})).status,400));
test("Reject unsigned employer session",async()=>assert.equal((await mock().send({op:"account"})).status,401));
test("Reject untrusted request",async()=>assert.equal((await mock(null,false).send({op:"request"})).status,403));
test("Employer logout clears cookie",async()=>{const m=mock("session");await m.send({op:"logout"});assert.equal(m.cookies[0][2].maxAge,0);});
for(const op of ["password","setPassword"])test(op+" stores session outside browser JS",async()=>{
 const m=mock(),r=await m.send({op,email:"hr@company.org",password:"a long test passphrase"});
 assert.deepEqual(r.body,{success:true});
 assert.equal(m.cookies[0][0],"employer_session");
 assert.equal(m.cookies[0][2].httpOnly,true);
 assert.equal(m.cookies[0][2].secure,true);
});
