"use strict";
const {actor,object,text,uuid,invalid}=require("./courseDraftService");
function offset(v){if(!Number.isInteger(v)||v<0||v>100000)invalid();return v;}
function boolean(v){if(typeof v!=="boolean")invalid();return v;}
function phase12Methods(run,scope){
 return {discussion(u,c,b){
  const action=b?.action,ids=[actor(u),uuid(c),scope,action];
  let payload;
  if(action==="list"){
   object(b,["action","filter","offset"],["lessonId"]);
   if(!["all","general","lesson"].includes(b.filter)||(b.filter==="lesson")!==(b.lessonId!==undefined))invalid();
   payload={filter:b.filter,offset:offset(b.offset),...(b.filter==="lesson"?{lessonId:uuid(b.lessonId)}:{})};
  }else if(action==="detail"){
   object(b,["action","threadId","offset"]);payload={threadId:uuid(b.threadId),offset:offset(b.offset)};
  }else if(action==="create"){
   object(b,["action","threadId","title","body"],["lessonId"]);
   payload={threadId:uuid(b.threadId),title:text(b.title,1,150),body:text(b.body,1,4000),...(b.lessonId!==undefined?{lessonId:uuid(b.lessonId)}:{})};
  }else if(action==="reply"){
   object(b,["action","threadId","replyId","body"]);payload={threadId:uuid(b.threadId),replyId:uuid(b.replyId),body:text(b.body,1,4000)};
  }else if(action==="pin"){
   actor(u,true);object(b,["action","threadId","pinned"]);payload={threadId:uuid(b.threadId),pinned:boolean(b.pinned)};
  }else if(action==="accept"){
   object(b,["action","threadId","replyId","accepted"]);payload={threadId:uuid(b.threadId),replyId:uuid(b.replyId),accepted:boolean(b.accepted)};
  }else if(action==="remove_thread"){
   object(b,["action","threadId"]);payload={threadId:uuid(b.threadId)};
  }else if(action==="remove_reply"){
   object(b,["action","threadId","replyId"]);payload={threadId:uuid(b.threadId),replyId:uuid(b.replyId)};
  }else invalid();
  return run("discussion",[...ids,JSON.stringify(payload)]);
 }};
}
module.exports={phase12Methods};
