"use strict";
const {randomBytes,createHash,createHmac,timingSafeEqual,createCipheriv,createDecipheriv}=require("node:crypto");
const passwords=require("./employerPassword");
const secret=()=>randomBytes(32).toString("hex");
const hash=v=>createHash("sha256").update(v).digest("hex");
function deny(code="42501"){throw Object.assign(new Error("School sign-in unavailable"),{code});}
function base32(bytes){
 const alphabet="ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
 let bits=0,value=0,out="";
 for(const byte of bytes){
  value=(value<<8)|byte;bits+=8;
  while(bits>=5){bits-=5;out+=alphabet[(value>>>bits)&31];}
 }
 return bits?out+alphabet[(value<<(5-bits))&31]:out;
}
function totp(seed,step){
 const b=Buffer.alloc(8);b.writeBigUInt64BE(BigInt(step));
 const mac=createHmac("sha1",seed).update(b).digest();
 return String((mac.readUInt32BE(mac[19]&15)&0x7fffffff)%1000000).padStart(6,"0");
}
function key(){
 const raw=process.env.INSTITUTION_MFA_KEY;
 if(!/^[a-f0-9]{64}$/i.test(raw||""))deny("CONFIG");
 return Buffer.from(raw,"hex");
}
function seal(origin,id,seed){
 const iv=randomBytes(12),cipher=createCipheriv("aes-256-gcm",key(),iv);
 cipher.setAAD(Buffer.from(JSON.stringify([origin,id])));
 const data=Buffer.concat([cipher.update(seed),cipher.final()]);
 return Buffer.concat([iv,cipher.getAuthTag(),data]).toString("base64");
}
function open(origin,id,sealed){
 const buf=Buffer.from(sealed,"base64"),dec=createDecipheriv("aes-256-gcm",key(),buf.subarray(0,12));
 dec.setAAD(Buffer.from(JSON.stringify([origin,id])));dec.setAuthTag(buf.subarray(12,28));
 return Buffer.concat([dec.update(buf.subarray(28)),dec.final()]);
}
const isToken=v=>typeof v==="string"&&/^[a-f0-9]{64}$/.test(v);
function exact(b,keys){
 if(Object.keys(b).length!==keys.length+1||keys.some(k=>!Object.hasOwn(b,k)))deny("22023");
}
function checkPassword(v){
 if(typeof v!=="string"||v.trim().length<15||v.length>128||/[\x00-\x1f\x7f]/.test(v))deny("22023");
}
async function authenticate(run,origin,b,ip){
 const rpc=async(op,proof,d)=>{
  const result=await run("SELECT public.institution_auth($1,$2,$3,$4) AS value",[op,proof,d]);
  if(result.limited)deny("P0429");
  return result;
 };
 if(b.op==="factor"){
  exact(b,["ticket","code","remember"]);
  if(!isToken(b.ticket)||typeof b.code!=="string"||!/^\d{6}$/.test(b.code)||typeof b.remember!=="boolean")deny("22023");
  const proof=hash(b.ticket),row=await rpc("attempt",proof,{});
  const seed=open(origin,row.staff,row.sealed),now=Math.floor(Date.now()/30000);
  const step=[now,now-1,now+1].find(n=>timingSafeEqual(Buffer.from(totp(seed,n)),Buffer.from(b.code)));
  if(step===undefined)deny();
  const session=secret();
  const result=await rpc("finish",proof,{step,next:hash(session),remember:b.remember});
  if(!result.saved)deny();
  return {session};
 }
 const ticket=secret();
 if(b.op==="password"){
  exact(b,["email","domain","password"]);checkPassword(b.password);
  if(typeof b.email!=="string"||!/^[-a-z0-9_+.']{1,64}@[a-z0-9.-]{1,189}$/i.test(b.email)||typeof b.domain!=="string"||!/^[-a-z0-9.]{0,240}$/i.test(b.domain))deny("22023");
  const address={email:b.email.toLowerCase(),domain:b.domain.toLowerCase().replace(/^www\./,"")};
  const proof=hash(address.email),row=await rpc("lookup",proof,{...address,source:hash(ip||"shared")});
  if(!await passwords.matches(b.password,row.pw))deny();
  await rpc("password",proof,{...address,pw:row.pw,ticket:hash(ticket)});
  return {ticket,setup:false};
 }
 if(b.op!=="begin")deny();
 exact(b,["token","password","recovery"]);
 if(!isToken(b.token)||typeof b.recovery!=="string"||b.recovery!==""&&!/^[a-f0-9]{32}$/.test(b.recovery))deny("22023");
 if(b.password!=="")checkPassword(b.password);
 const proof=hash(b.token),row=await rpc("link",proof,{});
 const d={staff:row.staff,ticket:hash(ticket)};
 if(b.recovery)d.backup=hash(b.recovery);
 const setup=row.setup||!!b.recovery;
 const result={ticket,setup};
 if(setup){
  const seed=randomBytes(20);
  result.seed=base32(seed);result.recovery=randomBytes(16).toString("hex");
  d.sealed=seal(origin,row.staff,seed);d.newBackup=hash(result.recovery);
 }
 if(b.password)d.pw=await passwords.encode(b.password);
 const saved=await rpc("begin",proof,d);
 if(saved.setup!==setup)deny();
 return result;
}
module.exports={authenticate,totp,base32,open,seal};
