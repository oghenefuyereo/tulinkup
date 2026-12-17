"use strict";
const {randomBytes,createHash,createCipheriv,createDecipheriv}=require("node:crypto");
const hash=v=>createHash("sha256").update(v).digest("hex");
const uuid=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const common=["id","revision"];
const student={
 peerList:["offset","search"],peerApply:[...common,"studentId","program","year","grade","course","code","motivation","experience","availability","file","consent"],
 peerWithdraw:common,peerFile:[...common,"file"],peerPublish:[...common,"visible"],peerSlot:[...common,"time"],
 peerRemoveSlot:[...common,"slot"],peerBook:["slot"]
};
const staff={
 peerList:["offset","search"],peerPolicy:["revision","paused","minimum","transcript"],
 peerDecision:[...common,"decision","note","compensation","hours"],peerInterview:[...common,"url"],peerRead:common
};
function fail(code="22023"){throw Object.assign(new Error("Campus application unavailable"),{code});}
function crypt(origin,id,field,value,decode=false){
 const root=process.env.PEER_APPLICATION_KEY;
 if(!/^[0-9a-f]{64}$/i.test(root||""))fail("CONFIG");
 const key=Buffer.from(root,"hex");
 const aad=Buffer.from(JSON.stringify(["campus-v1",origin,id,field]));
 if(decode){
  const buf=Buffer.from(value,"base64"),dec=createDecipheriv("aes-256-gcm",key,buf.subarray(0,12));
  dec.setAAD(aad);dec.setAuthTag(buf.subarray(12,28));
  return Buffer.concat([dec.update(buf.subarray(28)),dec.final()]);
 }
 const iv=randomBytes(12),enc=createCipheriv("aes-256-gcm",key,iv);
 enc.setAAD(aad);
 const body=Buffer.concat([enc.update(value),enc.final()]);
 return Buffer.concat([iv,enc.getAuthTag(),body]).toString("base64");
}
function integer(v,min,max){if(!Number.isInteger(v)||v<min||v>max)fail();}
async function peerHiring(run,origin,b,user,isStaff){
 const {op}=b,shape=isStaff?staff:student;
 if(typeof op!=="string"||!Object.hasOwn(shape,op))fail();
 if(isStaff){
  if(typeof b.session!=="string"||!/^[a-f0-9]{64}$/.test(b.session))fail("42501");
 }else{
  if(user?.role!=="student"||!user.userId||process.env.CAMPUS_MEMBERSHIP_ENABLED!=="true")fail("42501");
  if(typeof b.campus!=="string"||!/^[1-9]\d{0,18}$/.test(b.campus)||BigInt(b.campus)>9223372036854775807n)fail();
 }
 const fields=["op",isStaff?"session":"campus",...shape[op]];
 if(Object.keys(b).length!==fields.length||fields.some(k=>!Object.hasOwn(b,k)))fail();
 const d={...b};delete d.op;delete d.session;
 for(const k of ["id","slot"])if(k in d&&(typeof d[k]!=="string"||!uuid.test(d[k])))fail();
 for(const k of ["paused","visible","transcript"])if(k in d&&typeof d[k]!=="boolean")fail();
 if("revision" in d)integer(d.revision,0,2147483646);
 if("offset" in d)integer(d.offset,0,100000);
 for(const [k,min,max] of [["search",0,100],["studentId",1,64],["program",2,200],["course",2,100],["code",1,30],["experience",0,1000],["motivation",10,1200],["availability",3,500],["note",0,500],["compensation",0,200]]){
  if(!(k in d))continue;
  if(typeof d[k]!=="string"||d[k].trim().length<min||d[k].length>max||d[k].includes("\0"))fail();
  d[k]=d[k].trim();
 }
 if(op==="peerPolicy")integer(d.minimum,0,100);
 if(op==="peerApply"){
  integer(d.year,1,12);
  d.code=d.code.toUpperCase();
  if(d.consent!==true||!Number.isFinite(d.grade)||d.grade<0||d.grade>100||!/^[A-Z0-9][A-Z0-9 ._-]{0,29}$/.test(d.code))fail();
  d.privateId=crypt(origin,d.id,"student",Buffer.from(d.studentId));delete d.studentId;
 }
 if(op==="peerFile"||op==="peerApply"&&d.file!==null){
  if(typeof d.file!=="string"||d.file.length>700000)fail();
  const pdf=Buffer.from(d.file,"base64");
  if(pdf.length>524288||pdf.toString("base64")!==d.file||!pdf.subarray(0,5).equals(Buffer.from("%PDF-"))||!pdf.subarray(-1024).includes(Buffer.from("%%EOF")))fail();
  d.file=crypt(origin,d.id,"pdf",pdf);
 }
 if(op==="peerDecision"){
  if(!["review","documents","shortlisted","waitlisted","approved","declined","revoked"].includes(d.decision))fail();
  if(d.decision==="approved"){integer(d.hours,1,40);if(d.compensation.length<2)fail();}
  else if(d.hours!==null||d.compensation!=="")fail();
  if(d.decision==="documents"&&d.note.length<3)fail();
 }
 if(op==="peerInterview"){
  const prefix=origin+"/meetings/invite#token=";
  if(typeof d.url!=="string"||!d.url.startsWith(prefix)||!/^[a-f0-9]{64}$/.test(d.url.slice(prefix.length)))fail();
  d.digest=hash(d.url.slice(prefix.length));d.secret=crypt(origin,d.id,"invite",Buffer.from(d.url));delete d.url;
 }
 if(op==="peerSlot"&&(typeof d.time!=="string"||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:00\.000Z$/.test(d.time)||!Number.isFinite(Date.parse(d.time))||new Date(d.time).toISOString()!==d.time))fail();
 if(["peerSlot","peerBook"].includes(op)){
  if(process.env.MEETINGS_ENABLED!=="true"||process.env.MEETINGS_VIDEO_ENABLED!=="true")fail("CONFIG");
  d.notify=process.env.MEETINGS_NOTIFICATIONS_ENABLED==="true";
 }
 const result=await run("SELECT public.peer_hiring($1,$2,$3,$4,$5) AS value",[isStaff?null:user.userId,isStaff?hash(b.session):null,op,d]);
 if(op==="peerRead")return {studentId:crypt(origin,d.id,"student",result.privateId,true).toString(),file:result.file?crypt(origin,d.id,"pdf",result.file,true).toString("base64"):null};
 if(op==="peerList")for(const row of result.items){
  if(!isStaff&&row.encrypted_invite)row.invitation=crypt(origin,row.id,"invite",row.encrypted_invite,true).toString();
  delete row.encrypted_invite;
 }
 return result;
}
module.exports={peerHiring,crypt};
