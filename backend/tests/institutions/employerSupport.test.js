"use strict";
const test=require("node:test"),assert=require("node:assert/strict"),{randomUUID,createHash}=require("node:crypto");
const {validate,createRecruitment}=require("../../src/services/recruitment");
const origin="https://stage.example",session="a".repeat(64),id=randomUUID(),requestId=randomUUID(),admin={userId:"9",sessionVersion:2,sessionDigest:"b".repeat(64)};
test("support request contract separates employer and admin identities",()=>{
 assert.deepEqual(validate("employer",{op:"supportSend",session,requestId,body:" Hello "},origin),{requestId,body:"Hello"});
 assert.deepEqual(validate("admin",{op:"supportRead",id,ids:[requestId]},origin),{id,ids:[requestId]});
 for(const b of [{op:"supportThread",session,id,page:0},{op:"supportRead",session,ids:[]},{op:"supportRead",session,ids:Array(21).fill(id)},{op:"supportSend",session,requestId,body:" "},{op:"supportSend",session,requestId,body:"x".repeat(1501)},{op:"supportSend",requestId,body:"Hello"}])assert.throws(()=>validate("employer",b,origin));
 assert.throws(()=>validate("student",{op:"supportSummary"},origin));
 assert.throws(()=>validate("admin",{op:"supportThread",page:0},origin));
});
test("support RPC gets server scope, hashed employer proof and admin MFA proof",async()=>{
 const calls=[];
 const svc=createRecruitment({origin,db:{query:async(sql,args)=>{calls.push({sql,args});return {rows:[{value:{saved:true}}]};}}});
 await svc.call("employer",{op:"supportThread",session,page:0});
 assert.match(calls[0].sql,/public.hiring_support_api/);
 assert.deepEqual(calls[0].args,[origin,"employer",null,null,createHash("sha256").update(session).digest("hex"),"supportThread",{page:0}]);
 await svc.call("admin",{op:"supportSend",id,requestId,body:"Official"},admin);
 assert.deepEqual(calls[1].args,[origin,"admin","9",2,admin.sessionDigest,"supportSend",{id,requestId,body:"Official"}]);
 await assert.rejects(()=>svc.call("admin",{op:"supportInbox",page:0}),{code:"42501"});
});
