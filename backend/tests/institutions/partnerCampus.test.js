"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {randomUUID,createHash}=require("node:crypto");
const {createPortal}=require("../../src/services/institutionPortal");
const origin="https://school.invalid",session="1".repeat(64),id=randomUUID(),user={role:"student",userId:"44"};
const api=createPortal({origin,db:{async query(sql,args){return {rows:[{value:{sql,args}}]};}}});
process.env.CAMPUS_MEMBERSHIP_ENABLED="true";
test("Only normalized domain and authenticated subject reach lookup",async()=>{
 const {args}=await api.campus({op:"resolve",domain:"Students.School.edu"},user);
 assert.deepEqual(args,[origin,"44","resolve",{domain:"students.school.edu"}]);
});
for(const domain of ["a@school.edu","gmail.com","bad-.edu","a..edu","x@y@school.edu","-x.edu",null]){
 test("Reject invalid directory domain "+domain,()=>assert.rejects(api.campus({op:"resolve",domain},user),{code:"22023"}));
}
test("Students cannot impersonate a peer or staff",async()=>{
 await assert.rejects(api.campus({op:"partners",actor:"22"},user),{code:"22023"});
 await assert.rejects(api.campus({op:"partners"},{role:"tutor",userId:"44"}),{code:"42501"});
 await assert.rejects(api.directory({application:id,domain:"school.edu",country:"CA"},user),{code:"42501"});
});
test("Directory carries governor proof",async()=>{
 const {args}=await api.directory({application:id,domain:"school.edu",country:"CA"},{userId:"9",role:"admin",adminAccess:{tier:"super_admin"},sessionVersion:0,sessionDigest:session});
 assert.deepEqual(args,[origin,"9",0,session,id,"school.edu","CA"]);
});
test("Consent must be boolean and sharing is staff-only",async()=>{
 const q={op:"ask",question:"Where is the library?",campus:"9",consent:false};
 assert.equal((await api.campus(q,user)).args[3].consent,false);
 for(const delta of [{consent:"false"},{shared:true},{campus:9},{question:"   "}])await assert.rejects(api.campus({...q,...delta},user),{code:"22023"});
});
test("Staff commands hash the session and reject school overrides",async()=>{
 const b={session,op:"answer",id,answer:"Library",shared:false};
 const {args,sql}=await api.portal(b);
 assert.match(sql,/partner_manage/);assert.deepEqual(args,[origin,b.op,createHash("sha256").update(session).digest("hex"),{id,answer:"Library",shared:false}]);
 await assert.rejects(api.portal({...b,campus:"1"}),{code:"22023"});
 await assert.rejects(api.portal({...b,shared:1}),{code:"22023"});
});
test("Only public HTTPS resources",async()=>{
 const b={session,op:"resource",title:"Library",url:"https://school.edu/library"};
 await api.portal(b);
 for(const url of ["http://school.edu","https://127.0.0.1","https://user@school.edu","javascript:void(0)"])await assert.rejects(api.portal({...b,url}),{code:"22023"});
});

const fs=require("node:fs"),path=require("node:path");
const code=fs.readFileSync(path.join(__dirname,"../../../frontend/src/app/api/institutions/[operation]/route.js"),"utf8").replace(/^import .*$/gm,"").replace(/^export /gm,"");
async function proxy(operation,token,adminOrigin){
 const calls=[];
 const post=Function("NextResponse","cookies","isSameOriginAuthRequest","isJsonAuthRequest","isTrustedAdminOrigin","fetch","process",code+"\nreturn POST;")(
  {json:(body,options)=>({body,...options})},
  async()=>({get:k=>k==="tulinkup_token"&&token?{value:token}:undefined}),()=>true,()=>true,()=>adminOrigin,
  async(url,opts)=>{calls.push([url.pathname,opts.headers.Authorization]);return Response.json({success:true});},{env:{}});
 const res=await post(new Request("https://site.invalid/api/institutions/"+operation,{method:"POST",body:"{}"}),{params:{operation}});
 return [res.status,calls];
}
test("Campus uses account cookie",async()=>{
 assert.deepEqual(await proxy("campus",null,false),[401,[]]);
 assert.deepEqual(await proxy("campus","key",false),[200,[["/api/institutions/campus","Bearer key"]]]);
});
test("Directory uses the admin origin and authenticated route",async()=>{
 assert.deepEqual(await proxy("directory","key",false),[403,[]]);
 assert.deepEqual(await proxy("directory","key",true),[200,[["/api/admin/institution-directory","Bearer key"]]]);
});
