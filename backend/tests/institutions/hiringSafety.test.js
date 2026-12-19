"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {randomUUID,createHash}=require("node:crypto");
const {validate,createRecruitment}=require("../../src/services/recruitment");
const {totp,seal,open}=require("../../src/services/institutionAuth");
const passwords=require("../../src/services/employerPassword");
const origin="https://staging.example",id=randomUUID(),session="a".repeat(64);
process.env.INSTITUTION_MFA_KEY="a1".repeat(32);
const report={op:"reportJob",id,category:"Payment request",description:" Requests cash for processing. ",message:""};
const decision={op:"moderate",id,state:"removed",revision:1,jobRevision:4,note:"Payment requested."};
const hash=s=>createHash("sha256").update(s).digest("hex");
function mock(run){
 const calls=[];
 const svc=createRecruitment({origin,db:{query:async(_,args)=>{calls.push(args);return {rows:[{value:await run(args[5],args[6],args[4])}]};}}});
 return {calls,svc};
}
test("Report defaults to posting evidence",()=>assert.equal(validate("student",report,origin).description,"Requests cash for processing."));
test("Message report only identifies message",()=>assert.equal(validate("student",{...report,message:"71"},origin).message,"71"));
for(const [k,v] of Object.entries({category:"other",description:" ",message:"-1",reporter:15,snapshot:"fake",email:"x"}))test("Refuse report "+k,()=>assert.throws(()=>validate("student",{...report,[k]:v},origin)));
for(const k of ["reviewing","dismissed","removed"])test("Admin action "+k,()=>assert.equal(validate("admin",{...decision,state:k},origin).state,k));
for(const [k,v] of Object.entries({state:"purge",revision:0,jobRevision:-1,note:"",reviewer:1}))test("Refuse moderation "+k,()=>assert.throws(()=>validate("admin",{...decision,[k]:v},origin)));
for(const mode of ["student","employer","school"])test(mode+" cannot moderate",()=>assert.throws(()=>validate(mode,decision,origin)));
test("Reports require personal account",async()=>{await mock(()=>({})).svc.call("student",report,{role:"tutor",userId:1});await assert.rejects(mock(()=>({})).svc.call("student",report,{role:"admin",userId:1}),{code:"42501"});});
test("Review requires admin session",async()=>await assert.rejects(mock(()=>({})).svc.call("admin",decision,{userId:1}),{code:"42501"}));
for(const op of ["factorLookup","setupLookup","stageFactor","enableFactor"])test("Internal "+op+" refused",()=>assert.throws(()=>validate("employer",{op,session},origin)));
test("Reject malformed codes",()=>{
 for(const factor of ["12345",123456,"x".repeat(32),"1234567"])assert.throws(()=>validate("employer",{op:"exchange",token:session,factor},origin));
});
test("Enrollment and backup keep cleartext out of SQL",async()=>{
 const password="my long passphrase for testing",digest=await passwords.encode(password);
 let sealed,backup;
 const {svc,calls}=mock((op,d)=>{
  if(op==="setupLookup")return {company:id,digest,sealed,version:id};
  if(op==="stageFactor"){sealed=d.sealed;return {saved:true};}
  if(op==="enableFactor"){backup=d.backup;return {saved:true};}
  throw Error("Unexpected action");
 });
 const {setupKey}=await svc.call("employer",{op:"beginSetup",session,password});
 assert.match(setupKey,/^[A-Z2-7]{32}$/);
 assert.throws(()=>open(origin,id,sealed));
 const code=totp(open(origin,"employer:"+id,sealed),Math.floor(Date.now()/30000));
 const {recovery}=await svc.call("employer",{op:"confirmSetup",session,code});
 assert.match(recovery,/^[0-9a-f]{32}$/);assert.equal(hash(recovery),backup);
 for(const raw of [password,setupKey,recovery,session])assert.ok(!JSON.stringify(calls).includes(raw));
});
test("Link login submits verified step without raw code",async()=>{
 const seed=Buffer.alloc(20,1),sealed=seal(origin,"employer:"+id,seed);
 const step=Math.floor(Date.now()/30000);
 const {svc,calls}=mock(op=>op==="factorLookup"?{sealed,company:id,version:id}:{saved:true});
 await svc.call("employer",{op:"exchange",token:session,factor:totp(seed,step)});
 assert.equal(calls[1][6].step,step);assert.equal(calls[1][6].factorVersion,id);assert.ok(!("factor" in calls[1][6]));
});
test("Factor cannot be used across environments",async()=>{
 const sealed=seal("https://other.example","employer:"+id,Buffer.alloc(20,1));
 const {svc,calls}=mock(()=>({sealed,company:id,version:id}));
 await assert.rejects(svc.call("employer",{op:"exchange",token:session,factor:"111111"}));assert.equal(calls.length,1);
});
test("Challenge attempt limit blocks login",async()=>{
 const {svc,calls}=mock(()=>({limited:true}));
 await assert.rejects(svc.call("employer",{op:"exchange",token:session,factor:"111111"}),{code:"P0429"});assert.equal(calls.length,1);
});
test("Recovery only sends digest",async()=>{
 const factor="b".repeat(32);
 const {svc,calls}=mock(()=>({company:id,version:id,saved:true}));
 await svc.call("employer",{op:"exchange",token:session,factor});assert.equal(calls[1][6].backup,hash(factor));
 assert.ok(!JSON.stringify(calls).includes(factor));
});
