"use strict";
const {randomBytes,createHash}=require("node:crypto");
const {sendEmail,escapeHtml}=require("./emailService");
const {validateResourceUrl}=require("./communityPostService");
const digest=s=>createHash("sha256").update(s).digest("hex");
function bad(){throw Object.assign(new Error("Invalid application"),{code:"22023"});}
function clean(v,max,min=1){
 if(typeof v!=="string"||v.trim().length<min||v.length>max||/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(v))bad();
 return v.trim();
}
function validate(b){
 if(!b||typeof b.demo!=="boolean"||b.consent!==true||b.trap!==""||!Array.isArray(b.services)||
 !b.services.length||b.services.length>7||new Set(b.services).size!==b.services.length||
 b.services.some(s=>!["Peer tutoring","Sponsored tutoring","Courses","Virtual classrooms","Campus community","Reporting","Jobs and recruitment"].includes(s))||
 !["College","University","School","Training provider","Other"].includes(b.type)||
 !["Under 500","500–1,999","2,000–9,999","10,000+"].includes(b.size))bad();
 const email=clean(b.email,254).toLowerCase();
 if(!/^[a-z0-9_+.'-]{1,64}@[a-z0-9.-]+$/.test(email)||email.includes(".."))bad();
 const domain=email.split("@")[1];
 let site;
 try{site=new URL(validateResourceUrl(clean(b.website,500)));validateResourceUrl("https://"+domain);}catch{bad();}
 const host=site.hostname.replace(/^www\./,"");
 if(!host.includes(".")||!(domain===host||domain.endsWith("."+host))||
 /(^|\.)(gmail|outlook|hotmail|yahoo|icloud|protonmail|proton|live|aol|googlemail)\.com$/.test(domain))bad();
 const phone=clean(b.phone??"",35,0);
 if(phone&&!/^[0-9 +().x-]{6,35}$/.test(phone))bad();
 return {email,details:{institution:clean(b.institution,180,2),type:b.type,country:clean(b.country,90,2),
  website:site.origin,representative:clean(b.representative,120,2),role:clean(b.role,100,2),phone,
  size:b.size,services:b.services,demo:b.demo,message:clean(b.message??"",1500,0)}};
}
function template(kind,link){
 const [subject,body,label]={
  verify:["Verify your institutional email","Confirm your partnership request within 30 minutes. If you did not submit it, ignore this email.","Review and verify"],
  review:["New verified partnership request","A representative verified their email. Sign in to review the application and any demo request.","Review application"],
  receipt:["We received your partnership request","Our team will review your request and follow up by email.","Book a demo"],
  approved:["Your application is approved for onboarding","Our team will follow up about the partnership agreement and onboarding. Institutional access remains inactive until that process is complete.","Book a demo"],
  declined:["Update on your partnership application","We cannot proceed with this application at this time. Thank you for your interest in TuLinkUp.",""]
 }[kind];
 const detail=body+(link&&label==="Book a demo"?" This private booking link expires in seven days. No TuLinkUp account is required. Please do not forward it.":"");
 return {subject,text:[subject,detail,link].filter(Boolean).join("\n\n"),inlineMeetingLogo:true,
 html:'<div style="max-width:560px;margin:auto;font:16px/1.6 Arial;color:#173472"><div style="background:#173472;border-bottom:4px solid #f2c629;color:white;padding:22px;font-weight:bold;font-size:24px"><img src="cid:tulinkup-meetings-logo" width="32" alt=""> TuLinkUp</div><div style="padding:24px"><h2>'+subject+'</h2><p>'+detail+'</p>'+(link?'<a style="display:inline-block;background:#26469b;color:white;padding:12px 18px;border-radius:8px" href="'+escapeHtml(link)+'">'+label+'</a>':'')+'</div></div>'};
}
function createPartnerships({db,origin,mail=sendEmail,key=()=>process.env.MEETINGS_INVITATION_KEY}){
 const booking=(application,issued)=>require("./institutionDemos").guestPath(origin,application,key(),issued?Date.parse(issued):Date.now());
 const statements={
  apply:"SELECT public.institution_apply($1,$2,$3,$4) AS value",
  verify:"SELECT public.institution_verify($1,$2) AS value",
  review:"SELECT public.institution_review($1,$2,$3,$4,$5,$6,$7,$8,$9) AS value",
  mail:"SELECT public.institution_mail($1,$2,$3,$4) AS value"
 };
 const call=async(name,...args)=>(await db.query(statements[name],[origin,...args])).rows[0].value;
 let timer,running;
 async function drain(){
  for(let i=0;i<10;i++){
   const job=await call("mail",null,null,null);
   if(!job.id)return;
   let ok=false;
   try{
   const link=job.kind==="review"?origin+"/dashboard/admin/partnerships":["receipt","approved"].includes(job.kind)&&job.demo?origin+booking(job.application,job.issued):null;
   ok=(await mail({to:job.recipient,idempotencyKey:"partnership:"+job.id,...template(job.kind,link)}))?.sent===true;}catch{ /* retry below */ }
   if(!ok)console.warn("Partnership email delivery failed. Check provider settings.");
   await call("mail",job.id,job.lease,ok);
  }
 }
 function tick(){if(!running)running=drain().catch(()=>console.error("Partnership queue unavailable.")).finally(()=>{running=null;});return running;}
 return {
  async apply(b){
   const {email,details}=validate(b);
   const token=randomBytes(32).toString("hex");
   const {id}=await call("apply",email,details,digest(token));
   const result=await mail({to:email,idempotencyKey:"verify:"+id,...template("verify",origin+"/institutions/partner/verify#token="+token)});
   if(!result?.sent)throw new Error("Mail unavailable");
   return {};
  },
  async verify(b){
   if(typeof b?.token!=="string"||!/^[a-f0-9]{64}$/.test(b.token))bad();
   const data=await call("verify",digest(b.token));
   let path=null;
   if(data.demo){try{path=booking(data.applicationId);}catch{console.error("Demo signing configuration unavailable.");}}
   return {existing:data.existing,booking:path};
  },
  async review(b,user){
   if(user?.role!=="admin"||user.adminAccess?.tier!=="super_admin")throw Object.assign(new Error("Denied"),{code:"42501"});
   const ids=[user.userId,user.sessionVersion,user.sessionDigest];
   if(b?.action==="list"&&["pending","approved","declined"].includes(b.state)&&Number.isInteger(b.offset)&&b.offset>=0&&b.offset<=100000)
    return call("review",...ids,b.state,b.offset,null,null,null);
   if(b?.action!=="decide"||typeof b.id!=="string"||!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(b.id)||!["approved","declined"].includes(b.outcome))bad();
   return call("review",...ids,null,null,b.id,b.outcome,clean(b.note,1000));
  },
  start(){if(!timer){timer=setInterval(tick,15000);timer.unref();void tick();}},
  stop(){clearInterval(timer);timer=null;return running;},tick
 };
}
module.exports={createPartnerships,validate,template,digest};
