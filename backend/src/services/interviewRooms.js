"use strict";
const {createHash}=require("node:crypto");
function interviewRooms(origin,provider,check){
 const prefix="hiring-interview-"+createHash("sha256").update(origin).digest("hex").slice(0,24)+"-";
 const roomId=name=>typeof name==="string"&&name.startsWith(prefix)&&/^[a-f0-9-]{36}$/.test(name.slice(prefix.length))?name.slice(prefix.length):null;
 async function close(id){
  try{await provider().roomService.deleteRoom(prefix+id);return true;}
  catch{return false;}
 }
 async function guard(name,identity){
  const id=roomId(name);
  if(!id)return;
  if(!(await check(id))){await provider().roomService.deleteRoom(name);return;}
  if(identity&&!["candidate","recruiter"].includes(identity))await provider().roomService.removeParticipant(name,identity);
 }
 async function connect(result,student){
  const {roomService,generateLiveKitToken,LIVEKIT_URL}=provider();
  const name=prefix+result.room;
  if(!roomId(name)||!/^wss:\/\//.test(LIVEKIT_URL))throw Error("Interview configuration");
  let rooms=await roomService.listRooms([name]);
  if(!rooms.some(r=>r.name===name)){
   try{await roomService.createRoom({name,maxParticipants:2,emptyTimeout:60});}catch{/* Another host tab may have created the same room. */}
   rooms=await roomService.listRooms([name]);
  }
  if(!rooms.some(r=>r.name===name&&Number(r.maxParticipants)===2))throw Error("Room unavailable");
  const ttl=Math.min(45,Math.floor((Date.parse(result.until)-Date.now())/1000));
  if(!Number.isFinite(ttl)||ttl<1)throw Error("Time elapsed");
  const token=await generateLiveKitToken({roomName:name,userId:student?"candidate":"recruiter",fullName:student?"Applicant":"Recruiter",ttl:ttl+"s"});
  if(!(await check(result.room))){await close(result.room);throw Error("Interview unavailable");}
  return {connection:{url:LIVEKIT_URL,token,until:result.until}};
 }
 async function clean(){
  for(const r of await provider().roomService.listRooms())if(roomId(r.name))await guard(r.name).catch(()=>console.warn("Interview cleanup will retry"));
 }
 return {connect,clean,close,guardVerifiedEvent:async event=>{
  if(event.event==="participant_joined"||event.event==="room_started")await guard(event.room?.name,event.participant?.identity);
 }};
}
module.exports={interviewRooms};
