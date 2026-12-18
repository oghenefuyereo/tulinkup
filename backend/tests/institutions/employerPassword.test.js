"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {createRecruitment,validate}=require("../../src/services/recruitment");
const origin="https://site.example",token="a".repeat(64),password="a long test passphrase",email="hr@company.org";
const setup={op:"setPassword",email,password,token},login={op:"password",email,password};
function service(handler){
 return createRecruitment({origin,db:{async query(sql,args){
  assert.ok(!JSON.stringify(args).includes(password));
  assert.ok(!JSON.stringify(args).includes(token));
  return {rows:[{value:handler(args[5],args[6])}]};
 }}});
}
test("Set, authenticate, rotate and reject previous password",async()=>{
 let digest;
 const api=service((op,d)=>{
  if(op==="checkLink")return {valid:true};
  if(op==="passwordLookup")return {digest};
  if(op==="setPasswordFinish"){assert.match(d.digest,/^s1:[a-f0-9]{32}:[a-f0-9]{128}$/);digest=d.digest;}
  else{assert.equal(op,"passwordFinish");assert.equal(d.digest,digest);}
  return {saved:true};
 });
 const first=await api.call("employer",setup);
 assert.deepEqual(Object.keys(first),["session"]);
 assert.match(first.session,/^[a-f0-9]{64}$/);
 const second=await api.call("employer",login);
 assert.notEqual(first.session,second.session);
 const old=digest;
 await api.call("employer",{...setup,password:"a different long passphrase"});
 assert.notEqual(digest,old);
 await assert.rejects(api.call("employer",login),{code:"42501"});
});
for(const op of ["passwordLookup","checkLink","passwordFinish","setPasswordFinish"])
 test("HTTP blocks "+op,()=>assert.throws(()=>validate("employer",{op,session:token},origin)));
for(const [name,b] of Object.entries({short:{...setup,password:"short"},long:{...setup,password:"x".repeat(129)},missingToken:{...setup,token:null},spoof:{...login,session:token},badEmail:{...login,email:"bad"}}))
 test("Reject "+name,()=>assert.throws(()=>validate("employer",b,origin)));
test("Unknown account cannot sign in",async()=>await assert.rejects(service(()=>({digest:null})).call("employer",login),{code:"42501"}));
test("Limit stops login",async()=>await assert.rejects(service(()=>({limited:true})).call("employer",login),{code:"P0429"}));
test("Expired link cannot replace password",async()=>await assert.rejects(service(()=>({valid:false})).call("employer",setup),{code:"42501"}));
