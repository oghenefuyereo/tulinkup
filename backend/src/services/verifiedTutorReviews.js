"use strict";
const scope=()=>new URL(process.env.FRONTEND_URL||"http://localhost:3000").origin;
const id=v=>typeof v==="string"&&/^[1-9]\d{0,18}$/.test(v)&&BigInt(v)<=9223372036854775807n;
const uuid=v=>typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const page=v=>Number.isInteger(v)&&v>=0&&v<=100000;
const text=v=>typeof v==="string"&&v.trim().length>=1&&v.length<=800;
const adminActions=new Set(["admin_list","hide","restore","dismiss"]);
function parse(b) {
 const fail=()=>{throw Object.assign(new Error("Invalid review request."),{statusCode:400});};
 if(!b||typeof b!=="object"||Array.isArray(b))fail();
 const {action}=b;
 if(["inspect","save"].includes(action)){
  if(!["one_on_one","group"].includes(b.sessionType)||!id(b.sessionId))fail();
  const data={sessionType:b.sessionType,sessionId:b.sessionId};
  if(action==="save"){
   if(!Number.isInteger(b.rating)||b.rating<1||b.rating>5)fail();
   data.rating=b.rating;
   if(Object.hasOwn(b,"comment")){
    if(b.comment!==null&&(typeof b.comment!=="string"||b.comment.length>800))fail();
    data.comment=(b.comment??"").trim();
   }
  }
  return {action,data};
 }
 if(action==="admin_list"){
  if(!page(b.offset)||!["all","hidden","reported"].includes(b.filter))fail();
  return {action,data:{offset:b.offset,filter:b.filter}};
 }
 if(["reply","report","hide","restore","dismiss"].includes(action)){
  if(!uuid(b.reviewId)||!text(b.text))fail();
  return {action,data:{reviewId:b.reviewId,text:b.text.trim()}};
 }
 fail();
}
function paginate(value){
 const reviews=value?.reviews;
 if(!Array.isArray(reviews))throw Error("Review data unavailable.");
 return {reviews:reviews.slice(0,20),more:reviews.length>20};
}
async function publicReviews(db,tutorId,offset=0){
 if(!id(String(tutorId))||!page(offset))throw Object.assign(new Error("Invalid tutor or page."),{statusCode:400});
 const {rows}=await db.query("SELECT public.verified_review_public($1,$2::bigint,$3::integer) AS result",[scope(),String(tutorId),offset]);
 return paginate(rows[0]?.result);
}
async function reviewStats(db,tutorIds){
 if(!tutorIds.length)return new Map();
 try{
  const {rows}=await db.query("SELECT * FROM public.verified_review_stats($1,$2::bigint[])",[scope(),tutorIds.map(String)]);
  return new Map(rows.map(r=>[String(r.tutor_id),{rating:Number(r.rating),reviewCount:Number(r.review_count)}]));
 }catch{
  console.warn("Tutor review statistics unavailable.");
  return new Map();
 }
}
const statsFor=(stats,tutorId)=>stats.get(String(tutorId))||{rating:null,reviewCount:0};
async function runReview(db,actor,b,{transaction,verify}={}){
 const {action,data}=parse(b);
 if(!actor?.userId||!id(String(actor.userId)))throw Object.assign(Error("Sign in again."),{statusCode:401});
 if(["inspect","save"].includes(action)&&actor.role!=="student"||action==="reply"&&actor.role!=="tutor"||action==="report"&&!["student","tutor"].includes(actor.role)||adminActions.has(action)&&actor.role!=="admin")
  throw Object.assign(Error("Review access denied."),{statusCode:403});
 const run=async client=>{
  const {rows}=await client.query("SELECT public.verified_review_action($1::bigint,$2,$3,$4::jsonb) AS result",[String(actor.userId),scope(),action,JSON.stringify(data)]);
  if(!rows[0]?.result)throw Error("Review action unavailable.");
  return action==="admin_list"?paginate(rows[0].result):rows[0].result;
 };
 if(adminActions.has(action)){
  const transact=transaction||require("./adminTransactionService").withAdminTransaction;
  const check=verify||require("./adminPermissions").verifyAdminActor;
  return transact(actor.userId,async client=>{await check(client,actor,"reviews.delete");return run(client);});
 }
 return run(db);
}
async function queueReviewReminders(db){return db.query("SELECT public.verified_review_due_reminders($1)",[scope()]);}
module.exports={parse,publicReviews,reviewStats,statsFor,runReview,queueReviewReminders};
