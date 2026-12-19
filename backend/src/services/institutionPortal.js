"use strict";
const {peerHiring}=require("./peerHiring");
const {randomBytes,createHash}=require("node:crypto");
const {sendEmail,escapeHtml}=require("./emailService");
const {invitation}=require("./institutionOnboarding");
const secret=()=>randomBytes(32).toString("hex");
const digest=v=>createHash("sha256").update(v).digest("hex");
function bad(code="22023"){throw Object.assign(new Error("Portal unavailable"),{code});}
function valid(v,pattern){if(typeof v!=="string"||!pattern.test(v))bad();return v;}
const uuid=v=>valid(v,/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/);
const numeric=v=>{valid(v,/^[1-9]\d{0,18}$/);if(BigInt(v)>9223372036854775807n)bad();};
function fields(b,keys){
 if(!b||typeof b!=="object"||Object.keys(b).length!==keys.length||keys.some(k=>!Object.hasOwn(b,k)))bad();
}
const {normalizeSchoolEmail}=require("./campusDirectoryService");
const {validateResourceUrl}=require("./communityPostService");
function domain(v){
 valid(v,/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i);
 try{return normalizeSchoolEmail("m@"+v.toLowerCase()).domain;}catch{bad();}
}
const partnerOps={resources:["offset"],questions:["offset"],resource:["title","url"],unlist:["id"],answer:["id","answer","shared"],hide:["id"]};
const sponsoredOps={confirmTutor:["intake","id","subject","url"],removeTutor:["intake","id","listing"],sponsored:["offset"],openSponsored:["intake","terms"],pauseSponsored:["intake"],decideSponsored:["intake","id","decision"]};
const shape={...partnerOps,...sponsoredOps,request:["domain","email"],exchange:["token"],overview:[],logout:[],profile:["summary","color","version"],invite:["email"],revoke:["id"],
 students:["offset"],updates:["offset"],sessions:["offset"],tutors:["offset"],publish:["title","body","starts"],remove:["id"],review:["id","decision"],pause:["student","paused"]};
function parse(b){
 const op=b?.op;if(typeof op!=="string"||!Object.hasOwn(shape,op))bad();
 fields(b,["op",...shape[op],...(["request","exchange"].includes(op)?[]:["session"])]);
 const data={...b};delete data.op;delete data.session;delete data.token;
 if("offset" in data&&(!Number.isInteger(data.offset)||data.offset<0||data.offset>100000))bad();
 if("id" in data)uuid(data.id);
 if("intake" in data)uuid(data.intake);
 if(op==="decideSponsored"&&!["shortlisted","declined"].includes(data.decision))bad();
 if("email" in data)data.email=valid(data.email,/^[a-zA-Z0-9_+.'-]{1,64}@[a-zA-Z0-9.-]{1,189}$/).toLowerCase();
 if(op==="request"&&data.domain!=="")data.domain=valid(data.domain,/^[a-zA-Z0-9.-]{1,240}$/).toLowerCase().replace(/^www\./,"");
 if(op==="review"&&!["approved","declined"].includes(data.decision))bad();
 if(op==="pause"){numeric(data.student);if(typeof data.paused!=="boolean")bad();}
 if(op==="profile"){
  valid(data.color,/^#[a-fA-F0-9]{6}$/);
  if(!Number.isSafeInteger(data.version)||data.version<0||data.version>2147483646)bad();
 }
 if(op==="removeTutor")uuid(data.listing);
 if(op==="confirmTutor"){
  try{
   validateResourceUrl(data.url);
   if(/[?#]/.test(data.url))bad();
   data.url=new URL(data.url).href;
   if(data.url.length>1000)bad();
  }catch{bad();}
 }
 if(op==="resource"){
  try{validateResourceUrl(data.url);if(Buffer.byteLength(data.url)>1000)bad();}catch{bad();}
 }
 if(op==="answer"&&typeof data.shared!=="boolean")bad();
 for(const [name,min,max] of [["subject",2,100],["terms",10,1200],["answer",2,1200],["title",2,120],["body",2,1500],["summary",10,1200]])if(name in data){
  const v=data[name];if(typeof v!=="string"||v.trim().length<min||v.length>max||v.includes("\0"))bad();data[name]=v.trim();
 }
 if(op==="publish"&&data.starts!==null){
  valid(data.starts,/^\d{4}-\d\d-\d\dT\d\d:\d\d:00\.000Z$/);
  if(!Number.isFinite(Date.parse(data.starts))||new Date(data.starts).toISOString()!==data.starts)bad();
 }
 return data;
}
function createPortal({db,origin,mail=sendEmail}){
 async function run(sql,params){return (await db.query(sql,[origin,...params])).rows[0].value;}
 async function deliver(to,key,body){
  try{return (await mail({to,idempotencyKey:"institution-portal:"+key,...body}))?.sent===true;}
  catch{return false;}
 }
 async function portal(b,user,ip){
  if(["begin","factor","password"].includes(b?.op))return require("./institutionAuth").authenticate(run,origin,b,ip);
  if(b?.op==="exchange")bad("42501");
  if(b?.op==="recruitment")return require("./recruitment").createRecruitment({db,origin}).call("school",{...b.payload,session:b.session});
  if(typeof b?.op==="string"&&b.op.startsWith("peer"))return peerHiring(run,origin,b,null,true);
  if(b?.op==="platformAnnouncements"){
   fields(b,["op","session","offset"]);
   return require("./platformAnnouncements").createPlatformAnnouncements({db,scope:origin}).list(null,b.offset,b.session);
  }
  const data=parse(b),op=b.op;
  const call=(key,payload)=>run("SELECT public.institution_portal($1,$2,$3,$4) AS value",[op,digest(key),payload]);
  if(op==="request"){
   const key=secret(),row=await call(key,data);
   if(row.to){
    const url=origin+"/institutions/dashboard#login="+key;
    const text="Use this private link within 10 minutes to sign in or set your password. An authenticator app is required. Do not forward it. If you did not request access, ignore this email.";
    void deliver(row.to,digest(key),{subject:"Sign in to your TuLinkUp institution dashboard",text:text+"\n"+url,
     html:'<div style="font:16px/1.6 Arial;color:#173472"><h2>TuLinkUp for institutions</h2><p>'+text+'</p><a href="'+escapeHtml(url)+'">Sign in to your dashboard</a></div>'}).then(ok=>{if(!ok)console.warn("Institution sign-in mail unavailable.");});
   }
   return {};
  }
  if(typeof b.session!=="string"||!/^[a-f0-9]{64}$/.test(b.session))bad("42501");
  if(["sponsored","confirmTutor","removeTutor"].includes(op))return run("SELECT public.sponsored_school_listing($1,$2,$3,$4) AS value",[op,digest(b.session),data]);
  if(Object.hasOwn(sponsoredOps,op))return run("SELECT public.sponsored_school($1,$2,$3,$4) AS value",[op,digest(b.session),data]);
  if(Object.hasOwn(partnerOps,op))return run("SELECT public.partner_manage($1,$2,$3,$4) AS value",[op,digest(b.session),data]);
  if(op==="invite"){
   const key=secret();await call(b.session,{...data,digest:digest(key)});
   return {sent:await deliver(data.email,digest(key),invitation(origin,key,false))};
  }
  return call(b.session,data);
 }
 async function link(b,user){
  if(user?.role!=="admin"||user.adminAccess?.tier!=="super_admin"||!user.sessionDigest||!Number.isInteger(user.sessionVersion)||!user.userId)bad("42501");
  fields(b,["application","op","campus"]);
  if(!["options","link","unlink","enable","disable"].includes(b.op))bad();
  if(b.op!=="options")numeric(b.campus);else if(b.campus!==null)bad();
  if(["options","enable","disable"].includes(b.op))return run("SELECT public.sponsored_admin($1,$2,$3,$4,$5,$6,$7) AS value",[user.userId,user.sessionVersion,user.sessionDigest,uuid(b.application),b.op,b.campus]);
  return run("SELECT public.institution_link($1,$2,$3,$4,$5,$6,$7) AS value",[user.userId,user.sessionVersion,user.sessionDigest,uuid(b.application),b.op,b.campus]);
 }
 async function board(b,user){
  fields(b,[]);if(user?.role!=="student"||!user.userId)bad("42501");
  return run("SELECT public.institution_feed($1,$2) AS value",[user.userId]);
 }
 async function campus(b,user){
  if(typeof b?.op==="string"&&b.op.startsWith("peer"))return peerHiring(run,origin,b,user,false);
  if(process.env.CAMPUS_MEMBERSHIP_ENABLED!=="true")bad("P0404");
  if(user?.role!=="student"||!user.userId)bad("42501");
  const keys={directory:["campus","search","offset"],visibility:["listing","visible"],opportunities:[],applySponsored:["intake","subject","experience","consent"],withdrawSponsored:["intake"],resolve:["domain"],partners:[],hub:["campus","offset"],ask:["campus","question","consent"],withdraw:["campus","id"]};
  const op=b?.op;
  if(typeof op!=="string"||!Object.hasOwn(keys,op))bad();
  fields(b,["op",...keys[op]]);
  const data={...b};delete data.op;
  if(["opportunities","directory","visibility"].includes(op)){
   if(op==="directory"){
    numeric(data.campus);
    if(typeof data.search!=="string"||data.search.length>100||/[\x00-\x1f\x7f]/.test(data.search)||!Number.isInteger(data.offset)||data.offset<0||data.offset>20000)bad();
   }
   if(op==="visibility"){uuid(data.listing);if(typeof data.visible!=="boolean")bad();}
   return run("SELECT public.sponsored_student_listing($1,$2,$3,$4) AS value",[user.userId,op,data]);
  }
  if(["applySponsored","withdrawSponsored"].includes(op)){
   uuid(data.intake);
   if(op==="applySponsored"){
    if(data.consent!==true)bad();
    for(const [key,min,max] of [["subject",2,100],["experience",10,1200]]){
     const v=data[key];if(typeof v!=="string"||v.trim().length<min||v.length>max||v.includes("\0"))bad();
     data[key]=v.trim();
    }
   }
   return run("SELECT public.sponsored_student($1,$2,$3,$4) AS value",[user.userId,op,data]);
  }
  if(op==="resolve")data.domain=domain(data.domain);
  if("campus" in data)numeric(data.campus);
  if(op==="withdraw")uuid(data.id);
  if(op==="hub"&&(!Number.isInteger(data.offset)||data.offset<0||data.offset>100000))bad();
  if(op==="ask"){
   if(typeof data.consent!=="boolean"||typeof data.question!=="string"||data.question.trim().length<5||data.question.length>600||data.question.includes("\0"))bad();
   data.question=data.question.trim();
  }
  return run("SELECT public.partner_student($1,$2,$3,$4) AS value",[user.userId,op,data]);
 }
 async function directory(b,user){
  if(process.env.CAMPUS_MEMBERSHIP_ENABLED!=="true")bad("P0404");
  if(user?.role!=="admin"||user.adminAccess?.tier!=="super_admin"||!user.sessionDigest||!Number.isInteger(user.sessionVersion)||!user.userId)bad("42501");
  fields(b,["application","domain","country"]);
  return run("SELECT public.partner_directory($1,$2,$3,$4,$5,$6,$7) AS value",[user.userId,user.sessionVersion,user.sessionDigest,uuid(b.application),domain(b.domain),valid(b.country,/^[A-Z]{2}$/)]);
 }
 return {portal,link,board,campus,directory};
}
module.exports={createPortal,parse};
