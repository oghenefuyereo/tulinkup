"use strict";
const {createHmac,timingSafeEqual,createHash}=require("node:crypto");
const {sendEmail,escapeHtml}=require("./emailService");
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const fail=(code="22023")=>{throw Object.assign(new Error("Demo unavailable"),{code});};
function id(v){if(typeof v!=="string"||!UUID.test(v))fail();return v;}
function signature(origin,value,key){
 if(typeof key!=="string"||!/^[0-9a-f]{64}$/i.test(key))fail("CONFIG");
 return createHmac("sha256",Buffer.from(key,"hex")).update(JSON.stringify(["tulinkup-demo-access-v1",origin,value])).digest();
}
function guestPath(origin,application,key=process.env.MEETINGS_INVITATION_KEY,now=Date.now()){
 const value=id(application)+"."+Math.floor(now/1000+7*86400);
 return "/institutions/demo#access="+value+"."+signature(origin,value,key).toString("hex");
}
function guestId(origin,proof,key=process.env.MEETINGS_INVITATION_KEY,now=Date.now()){
 if(typeof proof!=="string"||proof.length>120)fail("42501");
 const parts=proof.split("."),[app,expiry,mac]=parts;
 if(parts.length!==3||!UUID.test(app)||!/^\d{10}$/.test(expiry)||Number(expiry)<=now/1000||
    !/^[a-f0-9]{64}$/.test(mac)||!timingSafeEqual(signature(origin,app+"."+expiry,key),Buffer.from(mac,"hex")))fail("42501");
 return app;
}
function input(body,staff){
 const {op}=body||{};
 const shape={list:["offset"],history:["offset"],requests:["offset"],invite:["application"],add:["host","time"],
   withdraw:["slot"],book:["slot"],move:["slot","previous"],cancel:["slot"],join:["slot"],start:["slot"],end:["slot"]};
 if(!Object.hasOwn(shape,op)||typeof op!=="string"||(!staff&&!["list","book","move","cancel","join"].includes(op)))fail();
 const fields=["op",...shape[op],...(!staff?["access"]:["book","move"].includes(op)?["application"]:[])];
 if(fields.some(k=>!Object.hasOwn(body,k))||Object.keys(body).some(k=>!fields.includes(k)))fail();
 for(const k of ["slot","previous","application"])if(fields.includes(k))id(body[k]);
 if(fields.includes("offset")&&(!Number.isInteger(body.offset)||body.offset<0||body.offset>100000))fail();
 if(op==="add"&&(typeof body.host!=="string"||!/^\d{1,19}$/.test(body.host)||BigInt(body.host)>9223372036854775807n||
    typeof body.time!=="string"||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:00\.000Z$/.test(body.time)||!Number.isFinite(Date.parse(body.time))||new Date(body.time).toISOString()!==body.time))fail();
 return body;
}
function message(job,origin,path){
 const subject=({invite:"Choose a time for your TuLinkUp demo",confirmed:"TuLinkUp demo confirmed",rescheduled:"TuLinkUp demo rescheduled",
   cancelled:"TuLinkUp demo cancelled",hour:"TuLinkUp demo starts within an hour",soon:"TuLinkUp demo starts within 15 minutes"})[job.kind];
 const when=job.starts_at?new Date(job.starts_at).toUTCString().replace("GMT","UTC")+" · 30 minutes":"";
 const instruction=job.kind==="cancelled"?"This time is no longer reserved.":job.for_host?"Sign in to your administrator dashboard to host.":"Use this private link within seven days. No account is needed. Please do not forward it.";
 const url=path?origin+path:"";
 return {to:job.recipient,subject,idempotencyKey:"institution-demo:"+job.id,inlineMeetingLogo:true,
 text:[subject,when,instruction,url].filter(Boolean).join("\n\n"),
 html:'<div style="max-width:540px;margin:auto;font:16px/1.6 Arial;color:#173472"><div style="background:#173472;color:white;border-bottom:4px solid #f4cd3b;padding:22px;font-size:22px"><img src="cid:tulinkup-meetings-logo" width="32" alt=""> TuLinkUp Team</div><div style="padding:22px"><h2>'+subject+'</h2><strong>'+when+'</strong><p>'+instruction+'</p>'+(url?'<a style="display:inline-block;padding:12px 18px;background:#26469b;color:white;border-radius:8px" href="'+escapeHtml(url)+'">Open demo schedule</a>':'')+'</div></div>'};
}
function createDemos({db,origin,mail=sendEmail,provider=()=>require("../config/livekit"),key=()=>process.env.MEETINGS_INVITATION_KEY}){
 const prefix="institution-demo-"+createHash("sha256").update(origin).digest("hex").slice(0,20)+"-";
 const worker=async(op,ref=null,lease=null,ok=null)=>(await db.query("SELECT public.institution_demo_worker($1,$2,$3,$4,$5) AS value",[origin,op,ref,lease,ok])).rows[0].value;
 const check=async slot=>(await worker("check",slot)).allowed===true;
 async function guard(name,identity){
  if(typeof name!=="string"||!name.startsWith(prefix)||!UUID.test(name.slice(prefix.length)))return;
  const room=provider().roomService;
  if(!await check(name.slice(prefix.length))){await room.deleteRoom(name);return;}
  if(identity&&!["team","representative"].includes(identity))await room.removeParticipant(name,identity);
 }
 async function handle(body,user){
  const staff=Boolean(user),b=input(body,staff);
  if(staff&&(user.role!=="admin"||!user.userId||!user.sessionDigest||!Number.isInteger(user.sessionVersion)))fail("42501");
  const application=staff?b.application??null:guestId(origin,b.access,key());
  const sql="SELECT public.institution_demo($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) AS value";
  const params=[origin,user?.userId??null,user?.sessionVersion??null,user?.sessionDigest??null,application,b.op,b.slot??null,b.previous??null,b.host??null,b.time??null,b.offset??0];
  const result=(await db.query(sql,params)).rows[0].value;
  if(!["start","join","end"].includes(b.op))return result;
  const name=prefix+b.slot;
  if(b.op==="end"){
   try{await provider().roomService.deleteRoom(name);}catch{console.warn("Demo room closure will be checked by the worker.");}
   return result;
  }
  const {roomService,generateLiveKitToken,LIVEKIT_URL}=provider();
  if(!/^wss:\/\//.test(LIVEKIT_URL))fail("CONFIG");
  let rooms=await roomService.listRooms([name]);
  if(!rooms.some(r=>r.name===name)){
   try{await roomService.createRoom({name,maxParticipants:2,emptyTimeout:60});}catch{ /* verify concurrent creation below */ }
   rooms=await roomService.listRooms([name]);
  }
  if(!rooms.some(r=>r.name===name&&Number(r.maxParticipants)===2))fail("CONFIG");
  const token=await generateLiveKitToken({roomName:name,userId:staff?"team":"representative",fullName:staff?"TuLinkUp Team":"Institution representative",ttl:"45s"});
  if(!await check(b.slot))fail("P0409");
  return {...result,connection:{token,url:LIVEKIT_URL}};
 }
 async function dispatch(){
  for(let i=0;i<20;i++){
   const job=await worker("claim");if(!job.id)return;
   let ok=false;
   try{
    const path=job.kind==="cancelled"?null:job.for_host?"/dashboard/admin/demos":guestPath(origin,job.application_id,key(),job.issued?Date.parse(job.issued):Date.now());
    ok=(await mail(message(job,origin,path)))?.sent===true;
   }catch{ /* bounded retry */ }
   if(!ok)console.warn("Demo email delivery failed. Check email and invitation settings.");
   await worker("finish",job.id,job.lease,ok);
  }
 }
 async function cleanup(){
  await worker("expire");
  for(const room of await provider().roomService.listRooms()){
   if(room.name.startsWith(prefix))await guard(room.name).catch(()=>console.warn("Demo room cleanup will retry."));
  }
 }
 let timer,cleaning,sending;
 function tick(){
  if(!cleaning)cleaning=cleanup().catch(()=>console.warn("Demo reconciliation unavailable.")).finally(()=>{cleaning=null;});
  if(!sending)sending=dispatch().catch(()=>console.warn("Demo notifications unavailable.")).finally(()=>{sending=null;});
  return Promise.all([cleaning,sending]);
 }
 return {guest:b=>handle(b,null),admin:(b,user)=>{if(!user)fail("42501");return handle(b,user);},
  guardVerifiedEvent:async e=>{if(e.event==="participant_joined")await guard(e.room?.name,e.participant?.identity);},
  start(){if(!timer){timer=setInterval(tick,15000);timer.unref();void tick();}},
  stop(){clearInterval(timer);timer=null;return Promise.all([cleaning,sending]);},tick};
}
module.exports={guestId,guestPath,createDemos,input,message};
