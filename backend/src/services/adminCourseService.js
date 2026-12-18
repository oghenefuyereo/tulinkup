"use strict";
const {object,text,uuid,choice,invalid,CourseError,mapCourseError}=require("./courseDraftService");
const {verifyAdminActor}=require("./adminPermissions");
const {meetingVideoEnabled}=require("./meetingRoomService");
const {meetingNotificationsEnabled}=require("./meetingNotificationService");
function page(value){if(!Number.isInteger(value)||value<0||value>100000)invalid();return value;}
function parse(b){
 const action=b?.action;let out={};
 if(action==="list"){object(b,["action","filter","offset"]);out={filter:choice(b.filter,["all","pending","published","reported","suspended"]),offset:page(b.offset)};}
 else if(["detail","reports","history"].includes(action)){object(b,["action","courseId","offset"]);out={courseId:uuid(b.courseId),offset:page(b.offset)};}
 else if(action==="lesson"){object(b,["action","courseId","lessonId"]);out={courseId:uuid(b.courseId),lessonId:uuid(b.lessonId)};}
 else if(action==="media"){object(b,["action","courseId","lessonId","mediaId"]);out={courseId:uuid(b.courseId),lessonId:uuid(b.lessonId),mediaId:uuid(b.mediaId)};}
 else if(["approve","reject","suspend","unpublish","restore"].includes(action)){
  object(b,["action","courseId","expectedState","fingerprint","note"]);
  if(typeof b.fingerprint!=="string"||! /^[a-f0-9]{64}$/.test(b.fingerprint))invalid();
  out={courseId:uuid(b.courseId),expectedState:choice(b.expectedState,["pending","approved","rejected","suspended","unpublished","published"]),fingerprint:b.fingerprint,note:text(b.note,1,2000)};
 }else if(["resolve","dismiss"].includes(action)){object(b,["action","courseId","reportId","note"]);out={courseId:uuid(b.courseId),reportId:uuid(b.reportId),note:text(b.note,1,2000)};}
 else invalid();
 return {action,data:out};
}
function createAdminCourseService({scope,signMedia,transaction=(...args)=>require("./adminTransactionService").withAdminTransaction(...args),verify=verifyAdminActor,liveReady=()=>meetingVideoEnabled()&&meetingNotificationsEnabled()}){
 return async function run(actor,b){
  if(actor?.role!=="admin"||actor.adminAccess?.tier!=="super_admin")throw new CourseError(403,"Super Administrator access required.");
  const {action,data}=parse(b);
  try{
   const result=await transaction(actor.userId,async client=>{
    await verify(client,actor,"super_admin");
    if(["suspend","unpublish"].includes(action))await client.query("SELECT set_config('tulinkup.live_courses_ready',$1,true)",[String(liveReady())]);
    const q=await client.query("SELECT public.course_admin($1::bigint,$2::text,$3::text,$4::jsonb) AS result",[actor.userId,scope,action,JSON.stringify(data)]);
    if(q.rowCount!==1||!q.rows[0]?.result||typeof q.rows[0].result!=="object")throw new CourseError(503,"Course moderation unavailable.");
    return q.rows[0].result;
   });
   if(action==="media")return signMedia(result,data.courseId,data.lessonId,data.mediaId);
   return result;
  }catch(e){
   if(e.statusCode===403)throw new CourseError(403,"Administrator session no longer authorized.");
   if(e.code==="P0412")throw new CourseError(412,"End the active live class before removing the course.");
   if(e.code==="P0414")throw new CourseError(503,"Live class services unavailable; no changes made.");
   throw mapCourseError(e);
  }
 };
}
module.exports={createAdminCourseService,parse};
