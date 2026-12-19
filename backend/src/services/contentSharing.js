"use strict";
const {makeSlug}=require("../utils/tutorSlug");
const kinds=new Set(["post","tutor","group","course","preview","job","company","certificate"]);
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const channels=new Set(["copy","native","whatsapp","facebook","linkedin","x","telegram","email","message"]);
function fail(code="22023"){throw Object.assign(Error("Sharing unavailable"),{code});}
function shape(b,keys){
 if(!b||typeof b!=="object"||Array.isArray(b)||Object.keys(b).length!==keys.length||keys.some(k=>!Object.hasOwn(b,k)))fail();
}
function id(kind,value){
 return kinds.has(kind)&&typeof value==="string"&&(["post","tutor","group"].includes(kind)?/^[1-9]\d{0,18}$/.test(value)&&BigInt(value)<=9223372036854775807n:uuid.test(value));
}
function validate(b){
 const action=b?.action;
 if(action==="status"){shape(b,["action","targets"]);if(!Array.isArray(b.targets)||b.targets.length<1||b.targets.length>20)fail();for(const t of b.targets){shape(t,["kind","id"]);if(!id(t.kind,t.id))fail();}return {action,data:{targets:b.targets}};}
 if(action==="feed"){shape(b,["action","offset"]);if(!Number.isInteger(b.offset)||b.offset<0||b.offset>100000)fail();return {action,data:{offset:b.offset}};}
 if(action==="report"){shape(b,["action","repostId","reason"]);if(typeof b.repostId!=="string"||!uuid.test(b.repostId)||typeof b.reason!=="string"||!b.reason.trim()||b.reason.length>500||b.reason.includes("\0"))fail();return {action,data:{repostId:b.repostId,reason:b.reason.trim()}};}
 if(!["target","repost","undo","intent"].includes(action)||!id(b.kind,b.id))fail();
 const extra=action==="repost"?["thoughts"]:action==="intent"?["channel"]:[];
 shape(b,["action","kind","id",...extra]);
 if(action==="repost"&&(typeof b.thoughts!=="string"||b.thoughts.length>1000||b.thoughts.includes("\0")||!["post","tutor","group","course","job","certificate"].includes(b.kind)))fail();
 if(action==="intent"&&!channels.has(b.channel))fail();
 return {action,kind:b.kind,id:b.id,data:Object.fromEntries(extra.map(k=>[k,b[k]]))};
}
function postEnabled(target,env){
 if(["course","preview","certificate"].includes(target.kind))return env.COURSES_ENABLED==="true";
 if(target.kind!=="post")return true;
 return env.STUDENT_COMMUNITY_ENABLED==="true"&&env.COMMUNITY_POSTS_ENABLED==="true"&&
  (target.postType==="text"||(env.COMMUNITY_EDUCATIONAL_CONTENT_ENABLED==="true"&&env.COMMUNITY_INTERACTIONS_ENABLED==="true"&&
   (target.postType!=="video"||env.COMMUNITY_VIDEOS_ENABLED==="true")));
}
function canonical(target){
 if(target.kind==="tutor")return {...target,path:"/tutors/"+makeSlug(target.title,target.id)};
 return target;
}
function createContentSharing({db,scope,env=process.env}){
 async function execute(user,b){
  const r=validate(b), actor=user?.userId??null;
  if(r.action!=="target"&&(!actor||!["student","tutor"].includes(user.role)))fail("42501");
  if(r.action!=="target"&&(env.STUDENT_COMMUNITY_ENABLED!=="true"||env.COMMUNITY_POSTS_ENABLED!=="true"))fail("42501");
  if(r.kind==="post"&&(env.STUDENT_COMMUNITY_ENABLED!=="true"||env.COMMUNITY_POSTS_ENABLED!=="true"))fail("P0404");
  const query=async (action,kind,target,data)=>(await db.query("SELECT public.content_sharing($1,$2::bigint,$3,$4,$5,$6::jsonb) AS result",[scope,actor,action,kind??null,target??null,JSON.stringify(data)])).rows[0].result;
  if(["post","course","preview","certificate"].includes(r.kind)&&["repost","intent"].includes(r.action)){
   const current=await query("target",r.kind,r.id,{});
   if(!postEnabled(current.target,env))fail("P0404");
   if(r.action==="repost"&&r.kind==="post"&&current.target.authorId!=null&&String(current.target.authorId)===String(actor))fail("42501");
  }
  const result=await query(r.action,r.kind,r.id,r.data);
  if(result.target){
   if(!postEnabled(result.target,env))fail("P0404");
   result.target=canonical(result.target);
   if((env.STUDENT_COMMUNITY_ENABLED!=="true"||env.COMMUNITY_POSTS_ENABLED!=="true"))result.target.canRepost=false;
  }
  if(result.statuses)result.statuses=result.statuses.filter(item=>postEnabled(item,env));
  if(result.items)result.items=result.items.filter(item=>postEnabled(item.target,env)).map(item=>({...item,target:canonical(item.target)}));
  return result;
 }
 async function admin(user,b){
  if(user?.role!=="admin"||user.adminAccess?.tier!=="super_admin"||!Number.isInteger(user.sessionVersion)||!user.sessionDigest)fail("42501");
  const action=b?.action;
  if(action==="analytics"){shape(b,["action"]);}
  else if(action==="list"){shape(b,["action","offset","hidden"]);if(!Number.isInteger(b.offset)||b.offset<0||b.offset>100000||typeof b.hidden!=="boolean")fail();}
  else {shape(b,["action","id","note"]);if(!["hide","restore","dismiss"].includes(action)||typeof b.id!=="string"||!uuid.test(b.id)||typeof b.note!=="string"||!b.note.trim()||b.note.length>500||b.note.includes("\0"))fail();}
  const data={...b};delete data.action;
  return (await db.query("SELECT public.content_repost_admin($1,$2::bigint,$3::integer,$4,$5,$6::jsonb) AS result",[scope,user.userId,user.sessionVersion,user.sessionDigest,action,JSON.stringify(data)])).rows[0].result;
 }
 return {execute,admin};
}
module.exports={createContentSharing,validate,id,canonical,postEnabled};
