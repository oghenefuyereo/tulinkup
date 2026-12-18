"use strict";
const test=require("node:test"),assert=require("node:assert/strict"),crypto=require("node:crypto");
const {authenticate,totp,base32,open}=require("../../src/services/institutionAuth");
const {encode}=require("../../src/services/employerPassword");
const origin="https://staging.invalid",staff=crypto.randomUUID(),token="0".repeat(64),seed=Buffer.from("12345678901234567890");
const begin={op:"begin",token,password:"",recovery:""};
const password={op:"password",email:"a@school.test",domain:"",password:"a valid long password"};
process.env.INSTITUTION_MFA_KEY=crypto.randomBytes(32).toString("hex");
test("RFC 6238 SHA1 truncated to six digits",()=>{
 assert.equal(totp(seed,1),"287082");assert.equal(totp(seed,Math.floor(1111111109/30)),"081804");
 assert.equal(base32(seed),"GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
});
test("Enrollment stores encrypted seed, only valid TOTP finishes",async()=>{
 let data,finished=0;
 const run=async(sql,[op,proof,d])=>{
  assert.notEqual(proof,token);
  if(op==="link")return {staff,setup:true};
  if(op==="begin"){data=d;return {setup:true};}
  if(op==="attempt")return {staff,sealed:data.sealed};
  assert.equal(op,"finish");finished++;return {saved:true};
 };
 const r=await authenticate(run,origin,begin);
 assert.equal(r.setup,true);assert.ok(!r.session);assert.ok(!JSON.stringify(data).includes(r.seed));assert.notEqual(r.recovery,data.newBackup);
 const raw=open(origin,staff,data.sealed);assert.equal(base32(raw),r.seed);
 assert.throws(()=>open(origin+"2",staff,data.sealed));assert.throws(()=>open(origin,crypto.randomUUID(),data.sealed));
 const step=Math.floor(Date.now()/30000),code=totp(raw,step),b={op:"factor",ticket:r.ticket,remember:false,code};
 const wrong=["000000","111111","222222","333333"].find(x=>![step-1,step,step+1].some(n=>totp(raw,n)===x));
 await assert.rejects(authenticate(run,origin,{...b,code:wrong}),{code:"42501"});assert.equal(finished,0);
 const final=await authenticate(run,origin,b);assert.equal(finished,1);assert.notEqual(final.session,r.ticket);assert.match(final.session,/^[a-f0-9]{64}$/);
});
test("Password proof only returns ticket and keeps plaintext out of SQL",async()=>{
 const pw=await encode(password.password);
 const run=async(sql,[op,proof,d])=>{
  assert.ok(!JSON.stringify(d).includes(password.password));return op==="lookup"?{pw}:{setup:false};
 };
 const r=await authenticate(run,origin,password);assert.deepEqual(Object.keys(r),["ticket","setup"]);assert.equal(r.setup,false);
 await assert.rejects(authenticate(run,origin,{...password,password:"incorrect password"}),{code:"42501"});
});
test("Enrolled user gets no seed or recovery key",async()=>{
 const r=await authenticate(async()=>({staff,setup:false}),origin,begin);
 assert.deepEqual(Object.keys(r),["ticket","setup"]);assert.equal(r.setup,false);
});
test("Invalid session injection rejected",async()=>await assert.rejects(authenticate(null,origin,{...begin,session:token}),{code:"22023"}));
test("Attempt limit survives failed codes",async()=>await assert.rejects(authenticate(async()=>({limited:true}),origin,{op:"factor",ticket:token,remember:false,code:"000000"}),{code:"P0429"}));
test("Recovery submits only the old code digest and prepares fresh secrets",async()=>{
 const recovery=crypto.randomBytes(16).toString("hex");
 let sent;
 const r=await authenticate(async(sql,[op,proof,d])=>{
  if(op==="link")return {staff,setup:false};
  sent=d;return {setup:true};
 },origin,{...begin,recovery});
 const digest=x=>crypto.createHash("sha256").update(x).digest("hex");
 assert.equal(sent.backup,digest(recovery));assert.equal(sent.newBackup,digest(r.recovery));
 assert.notEqual(sent.backup,sent.newBackup);assert.ok(!r.session);
 assert.equal(base32(open(origin,staff,sent.sealed)),r.seed);
});

test("Unconfigured account cannot start a password challenge",async()=>{
 let calls=0; await assert.rejects(authenticate(async(sql,[op])=>{calls++;assert.equal(op,"lookup");return {pw:null};},origin,password),{code:"42501"});assert.equal(calls,1);
});
