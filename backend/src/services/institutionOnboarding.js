"use strict";
const {createHash,randomBytes}=require("node:crypto");
const {Resolver}=require("node:dns/promises");
const {sendEmail,escapeHtml}=require("./emailService");
const hash=value=>createHash("sha256").update(value).digest("hex");
function fail(code="22023"){throw Object.assign(new Error("Onboarding unavailable"),{code});}
function exact(body,keys){
 if(!body||typeof body!=="object"||Array.isArray(body)||keys.length!==Object.keys(body).length||keys.some(k=>!Object.hasOwn(body,k)))fail();
}
function uuid(v){if(typeof v!=="string"||!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(v))fail();return v;}
function clean(v,min,max){
 if(typeof v!=="string"||v.trim().length<min||v.length>max||/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(v))fail();
 return v.trim();
}
async function logo(value){
 if(value===null)return null;
 if(typeof value!=="string"||value.length>360000||!/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/.test(value))fail();
 const sharp=require("sharp");
 try{
  const image=sharp(Buffer.from(value.split(",")[1],"base64"),{limitInputPixels:4096000,failOn:"warning"});
  const meta=await image.metadata();
  if(!["png","jpeg","webp"].includes(meta.format)||meta.pages>1)fail();
  const bytes=await image.rotate().resize(320,320,{fit:"inside",withoutEnlargement:true}).webp({quality:80}).toBuffer();
  if(bytes.length>66000)fail();
  return "data:image/webp;base64,"+bytes.toString("base64");
 }catch{fail();}
}
function invitation(origin,secret,primary){
 const url=origin+"/institutions/onboarding#token="+secret;
 const subject=primary?"Set up your institution on TuLinkUp":"Accept your institution administrator invitation";
 const body=(primary?"Submit your school profile and share the DNS instructions with your IT team. TuLinkUp reviews the profile before activation.":"Review your institution and accept the administrator assignment.")+" Use this private link within 48 hours. Do not forward it. If you were not expecting this, ignore this email.";
 return {subject,text:[subject,body,url].join("\n\n"),inlineMeetingLogo:true,
 html:'<div style="max-width:560px;margin:auto;font:16px/1.6 Arial;color:#173472"><div style="background:#173472;color:white;padding:22px;border-bottom:4px solid #f3c729"><img src="cid:tulinkup-meetings-logo" width="32" alt=""> TuLinkUp · Institutions</div><h2>'+subject+'</h2><p>'+body+'</p><a style="display:inline-block;padding:12px 18px;border-radius:8px;background:#26469b;color:white" href="'+escapeHtml(url)+'">Review invitation</a></div>'};
}
function createOnboarding({db,origin,mail=sendEmail,lookup=name=>new Resolver({timeout:3000,tries:2}).resolveTxt(name)}){
 async function rpc(user,aid,version,op,payload={}){
  const args=[origin,user?.userId??null,user?.sessionVersion??null,user?.sessionDigest??null,aid,version,op,payload];
  return (await db.query("SELECT public.institution_setup($1,$2,$3,$4,$5,$6,$7,$8) AS value",args)).rows[0].value;
 }
 async function setup(b,user){
  if(user?.role!=="admin"||user.adminAccess?.tier!=="super_admin"||!user.userId||!user.sessionDigest||!Number.isInteger(user.sessionVersion))fail("42501");
  const extra={get:[],return:["reason"],invite:[],verify:[],activate:["reason"],suspend:["reason"],deactivate:["reason"],staff:["email"],revoke:["staffId"]};
  if(typeof b?.op!=="string"||!Object.hasOwn(extra,b.op))fail();
  exact(b,["op","application","version",...extra[b.op]]);
  const aid=uuid(b.application),v=b.version,op=b.op;
  if(!Number.isInteger(v)||v<0||v>2147483646)fail();
  const run=(action,payload)=>rpc(user,aid,v,action,payload);
  if(op==="verify"){
   const info=await run("get");
   if(info.version!==v||!["invited","review","suspended"].includes(info.status))fail("P0409");
   if(!/^[a-z0-9.-]+\.[a-z]{2,63}$/.test(info.domain)||info.domain.length>240)fail();
   const challenge=uuid(info.challenge);
   let answers;
   try{answers=await lookup("_tulinkup."+info.domain+".");}
   catch(e){if(["ENODATA","ENOTFOUND"].includes(e.code))return {matched:false};throw e;}
   if(!answers.some(row=>row.join("")==="tulinkup-verification="+challenge))return {matched:false};
   return {...await run("verify",{challenge}),matched:true};
  }
  if(["invite","staff"].includes(op)){
   const token=randomBytes(32).toString("hex"),digest=hash(token),payload={digest};
   if(op==="staff"){
    payload.email=clean(b.email,5,254).toLowerCase();
    if(!/^[a-z0-9_+.'-]{1,64}@[a-z0-9.-]+$/.test(payload.email)||payload.email.includes(".."))fail();
   }
   const row=await run(op,payload);
   let sent=false;
   try{sent=(await mail({to:row.recipient,idempotencyKey:"institution-setup:"+digest,...invitation(origin,token,op==="invite")}))?.sent===true;}
   catch{ /* An administrator can rotate an undelivered link. */ }
   return {sent,version:row.version};
  }
  if(op==="revoke")return run(op,{staffId:uuid(b.staffId)});
  return run(op,op==="get"?{}:{reason:clean(b.reason,3,500)});
 }
 async function onboard(b){
  if(typeof b?.token!=="string"||!/^[0-9a-f]{64}$/.test(b.token)||!["preview","accept"].includes(b.op))fail();
  const payload={digest:hash(b.token)};
  const run=op=>rpc(null,null,null,op,payload);
  if(b.op==="preview"){exact(b,["op","token"]);return run("preview");}
  if(b.authorized!==true)fail();
  const info=await run("preview");
  exact(b,["op","token","authorized",...(info.primary?["name","summary","color","logo"]:[])]);
  payload.authorized=true;
  if(info.primary){
   payload.name=clean(b.name,2,180);payload.summary=clean(b.summary,10,1200);
   if(typeof b.color!=="string"||!/^#[a-f0-9]{6}$/i.test(b.color))fail();
   payload.color=b.color;payload.logo=await logo(b.logo);
  }
  return run("accept");
 }
 return {setup,onboard};
}
module.exports={createOnboarding,logo,invitation};
