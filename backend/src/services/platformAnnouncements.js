"use strict";
const {createHash}=require("node:crypto");
const fail=(code="22023")=>{throw Object.assign(Error("Announcement unavailable"),{code});};
const id=v=>typeof v==="string"&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(v);
const page=v=>Number.isInteger(v)&&v>=0&&v<=100000;
function shape(b,keys){if(!b||typeof b!=="object"||Array.isArray(b)||Object.keys(b).length!==keys.length||keys.some(k=>!Object.hasOwn(b,k)))fail();}
function text(v,max){if(typeof v!=="string"||v.length>max||!v.trim()||v.includes("\0"))fail();return v.trim();}
function date(v){if(typeof v!=="string"||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(v)||!Number.isFinite(Date.parse(v))||new Date(v).toISOString()!==v)fail();return v;}
function safeUrl(v,image=false){
 if(v===null)return null;
 if(typeof v!=="string"||v.length>1000||/[\s\\\x00-\x1f\x7f]/.test(v)||/%(?:2f|5c|0[0-9a-f])/i.test(v))fail();
 if(v.startsWith("/")&&!v.startsWith("//")){if(image&&!/^\/images\/[\w./-]+\.(png|jpe?g|webp|gif|avif)$/i.test(v))fail();return v;}
 try{const u=new URL(v);if(u.protocol!=="https:"||u.username||u.password||!u.hostname.includes("."))fail();return u.href;}catch{fail();}
}
function parse(b){
 const action=b?.action;
 if(action==="list"){shape(b,["action","offset"]);if(!page(b.offset))fail();return {action,data:{offset:b.offset}};}
 if(action==="create"||action==="update"){
  shape(b,["action","id",...(action==="update"?["version"]:[]),"title","body","audience","image_url","action_url","action_label","starts_at","ends_at","published","pinned","notify"]);
  if(!id(b.id)||!["everyone","student","tutor","institution"].includes(b.audience)||["published","pinned","notify"].some(k=>typeof b[k]!=="boolean"))fail();
  const data={title:text(b.title,150),body:text(b.body,4000),audience:b.audience,image_url:safeUrl(b.image_url,true),action_url:safeUrl(b.action_url),action_label:b.action_label===null?null:text(b.action_label,60),
   starts_at:date(b.starts_at),ends_at:b.ends_at===null?null:date(b.ends_at),published:b.published,pinned:b.pinned,notify:b.notify};
  if((data.action_url===null)!==(data.action_label===null)||data.ends_at&&data.ends_at<=data.starts_at)fail();
  if(action==="update"&&(!Number.isInteger(b.version)||b.version<0||b.version>=2147483647))fail();
  return {action,id:b.id,version:b.version,data};
 }
 if(["publish","unpublish","delete"].includes(action)){
  shape(b,["action","id","version"]);if(!id(b.id)||!Number.isInteger(b.version)||b.version<0||b.version>=2147483647)fail();
  return {action,id:b.id,version:b.version,data:{}};
 }
 fail();
}
function createPlatformAnnouncements({db,scope}){
 async function list(user,offset=0,schoolSession=null){
  if(!page(offset))fail();
  if(schoolSession!==null&&(typeof schoolSession!=="string"||! /^[a-f0-9]{64}$/.test(schoolSession)))fail("42501");
  const proof=schoolSession===null?null:createHash("sha256").update(schoolSession).digest("hex");
  const q=await db.query("SELECT public.platform_announcement_public($1,$2::bigint,$3,$4::integer) AS result",[scope,user?.userId??null,proof,offset]);
  return q.rows[0].result;
 }
 async function admin(user,b){
  if(user?.role!=="admin"||user.adminAccess?.tier!=="super_admin"||!Number.isInteger(user.sessionVersion)||!user.sessionDigest)fail("42501");
  const r=parse(b);
  const q=await db.query("SELECT public.platform_announcement_admin($1,$2::bigint,$3::integer,$4,$5,$6::uuid,$7::integer,$8::jsonb) AS result",
   [scope,user.userId,user.sessionVersion,user.sessionDigest,r.action,r.id??null,r.version??null,JSON.stringify(r.data)]);
  return q.rows[0].result;
 }
 async function due(){return (await db.query("SELECT public.platform_announcement_due($1) AS count",[scope])).rows[0].count;}
 return {list,admin,due};
}
function createAnnouncementWorker({service,intervalMs=60000}){
 let stopped=true,timer,active;
 function tick(){if(stopped)return;active=Promise.resolve().then(()=>service.due()).catch(()=>console.warn("Platform announcement delivery will retry.")).finally(()=>{active=null;if(!stopped)timer=setTimeout(tick,intervalMs);});}
 return {start(){if(!stopped)return;stopped=false;tick();},async stop(){stopped=true;clearTimeout(timer);await active;}};
}
module.exports={createPlatformAnnouncements,createAnnouncementWorker,parse,safeUrl};
