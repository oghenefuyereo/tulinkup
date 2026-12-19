"use strict";
const {createHash,randomBytes}=require("node:crypto");
const {validateResourceUrl}=require("./communityPostService");
const {sendEmail,escapeHtml}=require("./emailService");
const {crypt}=require("./peerHiring");
const hash=x=>createHash("sha256").update(x).digest("hex");
const secret=()=>randomBytes(32).toString("hex");
const uuid=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const token=/^[a-f0-9]{64}$/;
const security=require("./employerSecurity");
const passwords=require("./employerPassword");
const conversation={thread:"id before",sendMessage:"id requestId body",joinCall:"id revision",cancelCall:"id revision"};
const common={analytics:"page",work:"id",...conversation,offerCall:"id revision starts minutes",endCall:"id revision",editJob:"id revision title type location arrangement pay description deadline",network:"page",partner:"id state",jobs:"page",publish:"id title type location arrangement pay description deadline",close:"job",candidates:"job page",resume:"job id revision",decision:"job id revision state note url"};
const shapes={
 school:common,employer:{...common,
 supportSummary:"",supportThread:"page",supportRead:"ids",supportSend:"requestId body",
 desk:"section filter page",reviewApplicant:"id",preferences:"home",team:"page",inviteRecruiter:"email",acceptTeam:"id",removeTeam:"id",
 security:"",beginSetup:"password",confirmSetup:"code",revokeAccess:"",brand:"",saveBrand:"revision about industry location visible image logo",shareJob:"id revision visible",
 drafts:"page",createDraft:"id title type location arrangement pay description deadline",
 editDraft:"id revision title type location arrangement pay description deadline",deleteDraft:"id revision",publishDraft:"id revision",
 password:"email password",setPassword:"email password token",request:"email",exchange:"token",account:"",logout:"",register:"name website representative role about revision consent"},
 admin:{supportInbox:"page",supportThread:"id page",supportRead:"id ids",supportSend:"id requestId body",reports:"page filter",moderate:"id revision jobRevision state note",employers:"page",verify:"id revision state note"},
 student:{samples:"page",removeSamples:"id",...conversation,reportJob:"id category description message",myReports:"page",acceptCall:"id revision",declineCall:"id revision",alerts:"",addAlert:"filter query type arrangement location days consent",pauseAlert:"id",resumeAlert:"id",deleteAlert:"id",detail:"id",browse:"query filter page",mine:"filter page",profile:"",saveProfile:"headline skills experience portfolio certificate",apply:"id job letter file consent",save:"job saved",withdraw:"id revision"}
};
function deny(code="22023"){throw Object.assign(new Error("Recruitment unavailable"),{code});}
function str(v,max,min=1){
 if(typeof v!=="string"||v.length>max||v.trim().length<min||/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(v))deny();
 return v.trim();
}
function url(v){
 try{return validateResourceUrl(str(v,500));}catch{deny();}
}
function workAddress(value){
 const address=str(value,254).toLowerCase();
 if(!/^[a-z0-9_+.'-]{1,64}@[a-z0-9.-]+$/.test(address)||address.includes(".."))deny();
 const domain=address.split("@")[1];
 url("https://"+domain);
 if(!domain.includes(".")||/(^|\.)(gmail|outlook|hotmail|yahoo|icloud|protonmail|proton|live|aol|googlemail)\.com$/.test(domain))deny();
 return address;
}
function validate(mode,b,origin){
 const spec=shapes[mode];
 if(!spec||typeof b?.op!=="string"||!Object.hasOwn(spec,b.op))deny();
 const op=b.op,keys=spec[op]?spec[op].split(" "):[];
 if(["exchange","password","setPassword"].includes(op)&&"factor" in b){
  if(typeof b.factor!=="string"||! /^(?:[0-9]{6}|[a-f0-9]{32})?$/.test(b.factor))deny();
  keys.push("factor");
 }
 if(mode==="employer"&&"teamId" in b){
  if(typeof b.teamId!=="string"||!uuid.test(b.teamId)||!["desk","reviewApplicant","work","resume","decision"].includes(op)||
     (op==="decision"&&b.state!=="shortlisted")||(op==="desk"&&b.section!=="applicants"))deny("42501");
  keys.push("teamId");
 }
 if(op==="apply"&&"samples" in b){
  keys.push("samples","sampleConsent");
  if(b.sampleConsent!==true||!Array.isArray(b.samples)||!b.samples.length||b.samples.length>3)deny();
  const seen=new Set();
  for(const x of b.samples){
   if(!x||Object.keys(x).length!==2||!["project","certificate"].includes(x.kind)||
    typeof x.version!=="string"||!uuid.test(x.version)||seen.has(x.version.toLowerCase()))deny();
   seen.add(x.version.toLowerCase());
  }
 }
 if(op==="browse"&&"sort" in b)keys.push("type","arrangement","location","days","sort");
 if(mode==="school"||mode==="employer"&&!["exchange","request","password","setPassword"].includes(op)){
  keys.push("session");if(typeof b.session!=="string"||!token.test(b.session))deny("42501");
 }
 if(Object.keys(b).length!==keys.length+1||keys.some(k=>!Object.hasOwn(b,k)))deny();
 const d={...b};delete d.session;delete d.op;delete d.factor;
 for(const key of ["job","id"])if(key in d&&(typeof d[key]!=="string"||!uuid.test(d[key])))deny();
 if("page" in d&&(!Number.isInteger(d.page)||d.page<0||d.page>10000))deny();
 if("revision" in d&&(!Number.isInteger(d.revision)||d.revision<1||d.revision>2147483646))deny();
 if("consent" in d&&d.consent!==true)deny();
 if(op==="desk"&&(!["overview","applicants","pipeline","interviews","messages","notifications"].includes(d.section)||
   !["all","submitted","shortlisted","interview","declined","hired","unread","upcoming"].includes(d.filter)))deny();
 if(op==="preferences"&&!["overview","jobs","applicants","messages","interviews"].includes(d.home))deny();
 if(op==="inviteRecruiter")return {email:workAddress(d.email)};
 if(op==="reports"&&!["pending","history"].includes(d.filter))deny();
 if(op==="moderate"){
  if(!["reviewing","removed","dismissed"].includes(d.state)||!Number.isInteger(d.jobRevision)||d.jobRevision<1||d.jobRevision>2147483646)deny();
  d.note=str(d.note,500,5);
 }
 if(op==="reportJob"){
  if(!["Payment request","Impersonation","Misleading listing","Harassment","Personal data request","Other"].includes(d.category)||
    typeof d.message!=="string"||!/^([1-9][0-9]{0,17})?$/.test(d.message))deny();
  d.description=str(d.description,1000,10);
 }
 if(op==="beginSetup"||op==="confirmSetup"){
  if(op==="beginSetup"?(typeof d.password!=="string"||d.password.trim().length<15||d.password.length>128):(typeof d.code!=="string"||!/^\d{6}$/.test(d.code)))deny();
  return {};
 }
 if(op==="thread"&&(typeof d.before!=="string"||!/^([1-9][0-9]{0,17})?$/.test(d.before)))deny();
 if(op==="sendMessage"||op==="supportSend"){
  if(typeof d.requestId!=="string"||!uuid.test(d.requestId))deny();
  d.body=str(d.body,1500);
 }
 if(op==="supportRead"&&(!Array.isArray(d.ids)||d.ids.length<1||d.ids.length>20||d.ids.some(id=>typeof id!=="string"||!uuid.test(id))||new Set(d.ids).size!==d.ids.length))deny();
 if(op==="offerCall"&&(![15,30,45,60].includes(d.minutes)||typeof d.starts!=="string"||!Number.isFinite(Date.parse(d.starts))||new Date(d.starts).toISOString()!==d.starts))deny();
 if(op==="partner"&&!(mode==="school"?["invite","remove"]:["accept","remove"]).includes(d.state))deny();
 if(op==="password"||op==="setPassword"){
  if(typeof d.password!=="string"||d.password.length>128||d.password.trim().length<15||/[\x00-\x1f\x7f]/.test(d.password))deny();
  if(op==="setPassword"&&(typeof d.token!=="string"||!token.test(d.token)))deny();
  return {email:workAddress(d.email)};
 }
 if(op==="request")return {email:workAddress(d.email)};
 if(op==="exchange"){if(typeof d.token!=="string"||!token.test(d.token))deny();return {};}
 if(op==="saveBrand"||op==="shareJob"){
  if(typeof d.visible!=="boolean")deny();
  if(op==="shareJob")return d;
  if(!["keep","remove","replace"].includes(d.image)||typeof d.logo!=="string"||d.logo.length>699052||((d.image==="replace")!==!!d.logo))deny();
  return {...d,about:str(d.about,1200,10),industry:str(d.industry,80,0),location:str(d.location,100,0)};
 }
 if(op==="register"){
  const site=new URL(url(d.website));
  return {revision:d.revision,domain:site.hostname.replace(/^www\./,""),profile:{name:str(d.name,120,2),website:site.origin,representative:str(d.representative,100,2),role:str(d.role,80),about:str(d.about,800,0)}};
 }
 if(op==="createDraft"||op==="editDraft"){
  if(!["Full-time","Part-time","Internship","Co-op","Contract"].includes(d.type)||!["Remote","Hybrid","On-site"].includes(d.arrangement))deny();
  if(d.deadline!==null&&(typeof d.deadline!=="string"||!Number.isFinite(Date.parse(d.deadline))||new Date(d.deadline).toISOString()!==d.deadline))deny();
  return {id:d.id,...(op==="editDraft"?{revision:d.revision}:{}),deadline:d.deadline,info:{
   title:str(d.title,110,3),type:d.type,arrangement:d.arrangement,description:str(d.description,3500,0),
   location:str(d.location,100,0),pay:str(d.pay,120,0)
  }};
 }
 if(op==="publish"||op==="editJob"){
  if((mode!=="school"&&d.type==="Campus event")||!["Full-time","Part-time","Internship","Co-op","Contract","Campus event"].includes(d.type)||!["Remote","Hybrid","On-site"].includes(d.arrangement)||typeof d.deadline!=="string"||!Number.isFinite(Date.parse(d.deadline))||new Date(d.deadline).toISOString()!==d.deadline)deny();
  return {id:d.id,...(op==="editJob"?{revision:d.revision}:{}),deadline:d.deadline,info:{title:str(d.title,110,3),description:str(d.description,3500,30),location:str(d.location,100),pay:str(d.pay,120),type:d.type,arrangement:d.arrangement}};
 }
 if(op==="saveProfile")return {profile:{headline:str(d.headline,120,3),skills:str(d.skills,500,2),experience:str(d.experience,1500,0),portfolio:d.portfolio?url(d.portfolio):"",certificate:d.certificate?url(d.certificate):""}};
 if(op==="apply"){
  d.letter=str(d.letter,1800,20);
  if(d.file!==null){
   if(typeof d.file!=="string"||d.file.length>700000)deny();
   const p=Buffer.from(d.file,"base64");
   if(p.length>524288||p.toString("base64")!==d.file||p.subarray(0,5).toString()!=="%PDF-"||!p.subarray(-1024).includes(Buffer.from("%%EOF")))deny();
   d.resume=crypt(origin,d.id,"jobs-pdf",p);
  }
  delete d.file;
 }
 if(op==="verify"||op==="decision"){
  d.note=str(d.note,500,op==="verify"?3:0);
  if(!(op==="verify"?["approved","declined","suspended"]:["shortlisted","interview","hired","declined"]).includes(d.state))deny();
  if(d.state==="interview"){
   const prefix=origin+"/meetings/invite#token=";
   if(typeof d.url!=="string"||!d.url.startsWith(prefix)||!token.test(d.url.slice(prefix.length)))deny();
   d.digest=hash(d.url.slice(prefix.length));d.secret=crypt(origin,d.id,"jobs-interview",Buffer.from(d.url));
  }
  delete d.url;
 }
 if(op==="browse"||op==="addAlert"){
  d.query=str(d.query,100,0);
  if(!["all","placements","campus",...(op==="browse"?["saved","matches"]:[])].includes(d.filter))deny();
  if("type" in d){
   d.location=str(d.location,100,0);
   if(!["","Remote","Hybrid","On-site"].includes(d.arrangement)||!["","1","7","30"].includes(d.days)||
    !["","Full-time","Part-time","Contract","Internship","Co-op","Campus event"].includes(d.type)||
    (op==="browse"&&!["newest","deadline"].includes(d.sort)))deny();
  }
 }
 if(op==="mine"&&!["all","interviews"].includes(d.filter))deny();
 if(op==="save"&&typeof d.saved!=="boolean")deny();
 return d;
}
function createRecruitment({db,origin,mail=sendEmail,provider=()=>require("../config/livekit")}){
 const rooms=require("./interviewRooms").interviewRooms(origin,provider,async id=>(await rpc("callGuard",null,null,null,"check",{id})).allowed===true);
 async function rpc(mode,actor,version,proof,op,data){
  return (await db.query("SELECT public.hiring_api($1,$2,$3,$4,$5,$6,$7) AS value",[origin,mode,actor,version,proof,op,data])).rows[0].value;
 }
 async function deliver(to,key,subject,message,link){
  try{return (await mail({to,idempotencyKey:"recruitment:"+key,subject,text:message+"\n"+link,html:'<div style="font:16px/1.6 Arial;color:#173472"><h2>TuLinkUp Jobs</h2><p>'+escapeHtml(message)+'</p><a href="'+escapeHtml(link)+'">Open TuLinkUp</a></div>'}))?.sent===true;}catch{return false;}
 }
 async function call(mode,b,user,ip){
  if(mode==="student"&&(!["student","tutor"].includes(user?.role)||!user.userId)||mode==="admin"&&(!user?.userId||!user.sessionDigest))deny("42501");
  const d=validate(mode,b,origin),op=b.op;
  if(op.startsWith("support"))return (await db.query("SELECT public.hiring_support_api($1,$2,$3,$4,$5,$6,$7) AS value",[origin,mode,mode==="admin"?user.userId:null,mode==="admin"?user.sessionVersion:null,mode==="admin"?user.sessionDigest:hash(b.session),op,d])).rows[0].value;
  const auth=(proof,action,input)=>rpc("employer",null,null,proof,action,input);
  if(op==="beginSetup"||op==="confirmSetup")return security.setup(auth,origin,b);
  const signed=["student","admin"].includes(mode);
  if(op==="password"||op==="setPassword"){
   const setup=op==="setPassword",proof=setup?hash(b.token):null;
   const record=await rpc(mode,null,null,proof,setup?"checkLink":"passwordLookup",{...d,hash:hash(d.email),ip:hash(ip||"unknown")});
   if(record.limited)deny("P0429");
   if(setup?!record.valid:!(await passwords.matches(b.password,record.digest)))deny("42501");
   const digest=setup?await passwords.encode(b.password):record.digest;
   const session=secret();
   const extra=await security.factor(auth,origin,proof,{email:d.email,digest},b.factor);
   const result=await rpc(mode,null,null,proof,setup?"setPasswordFinish":"passwordFinish",{...d,...extra,digest,next:hash(session)});
   if(result.saved!==true)deny("42501");
   return {session};
  }
  if(op==="request"){
   const code=secret();
   const answer=await rpc(mode,null,null,hash(code),op,{...d,hash:hash(d.email),ip:hash(ip||"unknown")});
   if(answer.to&&!await deliver(answer.to,hash(code),"Sign in to TuLinkUp for employers","Use this private link within 10 minutes to sign in or set a new employer password. Never share this link. If you did not request it, ignore this email.",origin+"/employers#login="+code))deny("MAIL");
   return {};
  }
  if(op==="exchange"){
   const extra=await security.factor(auth,origin,hash(b.token),{},b.factor);
   const session=secret();await rpc(mode,null,null,hash(b.token),op,{...extra,next:hash(session)});return {session};
  }
  if(op==="saveBrand"&&d.image==="replace"){
   await rpc("employer",null,null,hash(b.session),"brand",{});
   d.logo=await require("./jobLogo").normalizeLogo(d.logo);
  }
  const value=await rpc(mode,signed?user.userId:null,mode==="admin"?user.sessionVersion:null,mode==="admin"?user.sessionDigest:signed?null:hash(b.session),op,d);
  if(op==="inviteRecruiter"){
   const sent=await deliver(d.email,"team-"+value.id,"TuLinkUp recruiter invitation",
    value.company+" invited you to review applications and shortlist candidates. Sign in with this approved work address, then open Team members within seven days. You can decline there.",origin+"/employers");
   return {saved:true,sent};
  }
  if(op==="joinCall")return rooms.connect(value,mode==="student");
  if(value.closeRoom)return {saved:true,closed:await rooms.close(value.closeRoom)};
  if(op==="resume")return {file:crypt(origin,d.id,"jobs-pdf",value.resume,true).toString("base64")};
  if(op==="mine")for(const x of value.items)if(x.invite)x.invite=crypt(origin,x.id,"jobs-interview",x.invite,true).toString();
  return value;
 }
 let timer,running;
 async function alerts(){
  const run=(op,data)=>rpc("digest",null,null,null,op,data);
  for(let i=0;i<20;i++){
   const item=await run("claim",{});
   if(item.skip)continue;
   if(!item.id)break;
   const sent=await deliver(item.to,"alerts:"+item.id,"New matches for your TuLinkUp job alerts",
    "New opportunities match your saved searches. Sign in to see current openings or pause or delete your alerts under Job alerts.",origin+"/jobs?alerts=1");
   await run("finish",{id:item.id,lease:item.lease,sent});
  }
 }
 async function drain(){
  const run=(action,data)=>rpc("mail",null,null,null,action,data);
  for(let i=0;i<10;i++){
   const item=await run("claim",{});
   if(item.skip)continue;
   if(!item.id)break;
   if(/^(chat|call)_/.test(item.kind)){
    const team=item.kind.includes("_team_");
    const link=team?(item.team==="school"?"/institutions/dashboard":"/employers"):"/jobs?applications=1";
    const title=({note:"New recruitment message",offer:"Interview invitation",accept:"Interview confirmed",decline:"Interview declined",cancel:"Interview cancelled",reminder:"Interview starting soon"})[item.kind.split("_")[2]]||"Recruitment update";
    const sent=await deliver(item.to,item.id,"TuLinkUp · "+title,title+". Sign in to your "+(team?"recruitment dashboard":"applications")+" to see the details.",origin+link);
    await run("finish",{id:item.id,lease:item.lease,sent});continue;
   }
   const alert=({employer_recovered:"A recovery code was used. Set up two-step verification again.",employer_secured:"Two-step verification was enabled.",password_changed:"Your employer password was set or changed."})[item.kind];
   if(alert){
    const sent=await deliver(item.to,item.id,"TuLinkUp employer security update",alert+" If this was unexpected, secure your work email and contact TuLinkUp support.",origin+"/employers");
    await run("finish",{id:item.id,lease:item.lease,sent});continue;
   }
   const employer=item.kind.startsWith("employer_");
   const path=employer||item.kind==="company_application"?"/employers":item.kind==="school_application"?"/institutions/dashboard":"/jobs?applications=1";
   const msg=item.kind==="employer_support_message"?"TuLinkUp Administration sent you a new message. Open Messages in your employer dashboard.":item.kind==="employer_suspended"?"Your TuLinkUp employer account has been suspended. Contact TuLinkUp support for assistance.":employer?"Your employer account review has been updated.":item.kind.endsWith("_application")?"A candidate has applied to one of your listings. Open your recruitment dashboard.":"Your application status has changed. Check My applications for the latest update.";
   const sent=await deliver(item.to,item.id,"TuLinkUp Jobs update",msg,origin+path);
   await run("finish",{id:item.id,lease:item.lease,sent});
  }
 }
 function tick(){return running??=Promise.allSettled([drain(),alerts()]).then(results=>{if(results.some(r=>r.status==="rejected"))console.warn("Recruitment worker unavailable");}).catch(()=>console.warn("Recruitment worker unavailable")).finally(()=>{running=null;});}
 async function publicPage(kind,id,page="0"){
  if(!["company","job","logo"].includes(kind)||typeof id!=="string"||!uuid.test(id)||typeof page!=="string"||!/^([0-9]{1,4}|10000)$/.test(page))deny("P0404");
  const result=await rpc("web",null,null,null,kind,{id,page:Number(page)});
  return {...result,origin};
 }
 let cleanupTimer;
 const cleanup=()=>rooms.clean().catch(()=>console.warn("Interview cleanup unavailable"));
 return {call,publicPage,tick,guardVerifiedEvent:rooms.guardVerifiedEvent,start(){if(!timer){cleanupTimer=setInterval(cleanup,30000);cleanupTimer.unref();timer=setInterval(tick,30000);timer.unref();void tick();}},stop(){clearInterval(cleanupTimer);clearInterval(timer);timer=null;return running;}};
}
function mountRecruitment(app,service){
 const {protect}=require("../middleware/authMiddleware"),{requireAdmin,requireSuperAdmin}=require("../middleware/adminMiddleware");
 app.get("/api/recruitment/public/:kind/:id",async(req,res)=>{
  res.set("Cache-Control","private, no-store");
  res.set("X-Content-Type-Options","nosniff");
  try{
   const {kind,id}=req.params;
   const info=await service.publicPage(kind,id,req.query.page);
   if(kind==="logo")return res.type("image/webp").send(Buffer.from(info.logo,"base64"));
   return res.json(info);
  }catch(e){return res.status(e.code==="P0404"?404:503).json({success:false});}
 });
 for(const mode of Object.keys(shapes)){
  const auth=mode==="admin"?[protect,requireAdmin,requireSuperAdmin]:mode==="student"?[protect]:[];
  app.post("/api/recruitment/"+mode,...auth,async(req,res)=>{
   res.set("Cache-Control","private, no-store");
   try{
    if(!req.is("application/json")||!req.body||Buffer.byteLength(JSON.stringify(req.body))>((mode==="student"&&req.body.op==="apply")||(mode==="employer"&&req.body.op==="saveBrand")?740000:24000))deny();
    const result=await service.call(mode,req.body,req.user,req.ip);
    return res.json({success:true,...result});
   }catch(e){return res.status(new Map([["P0428",428],["P0429",429],["42501",403],["22023",400],["P0404",404],["P0409",409]]).get(e.code)||503).json({success:false});}
  });
 }
}
module.exports={validate,createRecruitment,mountRecruitment};
