"use strict";
const {randomBytes,createHash,timingSafeEqual}=require("node:crypto");
const {base32,totp,seal,open}=require("./institutionAuth");
const passwords=require("./employerPassword");
const digest=value=>createHash("sha256").update(value).digest("hex");
function reject(code="P0428"){throw Object.assign(Error("Employer security check failed"),{code});}
function decodeStep(origin,record,code){
 if(!record.sealed||!record.version||!record.company||!/^\d{6}$/.test(code))reject();
 const seed=open(origin,"employer:"+record.company,record.sealed);
 const t=Math.floor(Date.now()/30000);
 const step=[t,t-1,t+1].find(v=>timingSafeEqual(Buffer.from(totp(seed,v)),Buffer.from(code)));
 if(step===undefined)reject();
 return {step,factorVersion:record.version};
}
async function factor(run,origin,proof,credentials,code){
 if(!code)return {};
 const record=await run(proof,"factorLookup",credentials);
 if(record.limited)reject("P0429");
 if(/^[0-9a-f]{32}$/.test(code))return {backup:digest(code),factorVersion:record.version};
 return decodeStep(origin,record,code);
}
async function setup(run,origin,body){
 const proof=digest(body.session);
 const record=await run(proof,"setupLookup",{});
 if(record.limited)reject("P0429");
 if(body.op==="beginSetup"){
  if(!await passwords.matches(body.password,record.digest))reject("42501");
  const seed=randomBytes(20);
  const sealed=seal(origin,"employer:"+record.company,seed);
  if(!(await run(proof,"stageFactor",{sealed,digest:record.digest})).saved)reject();
  return {setupKey:base32(seed)};
 }
 const auth=decodeStep(origin,record,body.code);
 const recovery=randomBytes(16).toString("hex");
 if(!(await run(proof,"enableFactor",{...auth,backup:digest(recovery)})).saved)reject();
 return {recovery};
}
module.exports={factor,setup};
