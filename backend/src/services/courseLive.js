"use strict";
const {actor,object,uuid,revision,invalid}=require("./courseDraftService");
const {meetingVideoEnabled}=require("./meetingRoomService");
const {meetingNotificationsEnabled}=require("./meetingNotificationService");

function sessionArgs(user,course,scope,b){
  object(b,["lessonId","revision","startsAt","minutes"]);
  if(b.startsAt!==null||b.minutes!==null){
    if(!Number.isInteger(b.minutes)||b.minutes<15||b.minutes>120||
       typeof b.startsAt!=="string"||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:00\.000Z$/.test(b.startsAt)||
       !Number.isFinite(Date.parse(b.startsAt))||new Date(b.startsAt).toISOString()!==b.startsAt)invalid();
  }
  return [actor(user,true),uuid(course),scope,revision(b.revision,1),uuid(b.lessonId),b.startsAt,b.minutes];
}
function liveStatement(name,sql,ready=()=>meetingVideoEnabled()&&meetingNotificationsEnabled()){
  if(!["publication","enrol"].includes(name))return sql;
  // The materialized row is evaluated before the volatile RPC, in this statement only.
  return "WITH flags AS MATERIALIZED (SELECT set_config('tulinkup.live_courses_ready','"+
    (ready()?"true":"false")+"',true)) "+sql+" FROM flags";
}
module.exports={sessionArgs,liveStatement};
