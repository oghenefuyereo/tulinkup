"use strict";
const {randomUUID}=require("node:crypto");
const test=require("node:test"),assert=require("node:assert/strict");
const {createRecruitment,validate}=require("../../src/services/recruitment");
const origin="https://demo.example",session="f".repeat(64),id=randomUUID(),student={role:"student",userId:9};
const offer={id,op:"offerCall",revision:2,starts:new Date(Date.now()+600000).toISOString(),minutes:30,session};
const message={id,op:"sendMessage",requestId:randomUUID(),body:" Hello "};
const join={op:"joinCall",id,revision:3};
for(const mode of ["employer","school"]){
 test(mode+" can propose",()=>assert.equal(validate(mode,offer,origin).minutes,30));
 test(mode+" cannot accept",()=>assert.throws(()=>validate(mode,{...join,session,op:"acceptCall"},origin)));
 test(mode+" can end",()=>assert.equal(validate(mode,{...join,session,op:"endCall"},origin).id,id));
}
for(const [key,value] of Object.entries({session:"",id:"bad",revision:0,starts:"later",minutes:90,room:"forced"}))
 test("Offer rejects "+key,()=>assert.throws(()=>validate("employer",{...offer,[key]:value},origin)));
for(const [key,value] of Object.entries({body:" ",requestId:"fake",sender:1,recipient:10,stage:"hired"}))
 test("Message rejects "+key,()=>assert.throws(()=>validate("student",{...message,[key]:value},origin)));
test("Trims message",()=>assert.equal(validate("student",message,origin).body,"Hello"));
test("Oversize message denied",()=>assert.throws(()=>validate("student",{...message,body:"a".repeat(1501)},origin)));
for(const op of ["endCall","callGuard","offerCall"])test("Student denied "+op,()=>assert.throws(()=>validate("student",{...join,op},origin)));
function mock(allowed=true,mailItem=null){
 const log=[],rooms=[],room=randomUUID(),deliveries=[];
 const provider=()=>({LIVEKIT_URL:"wss://example.org",generateLiveKitToken:async spec=>{log.push(spec);return "short-token";},
 roomService:{listRooms:async()=>rooms,createRoom:async spec=>rooms.push(spec),deleteRoom:async name=>log.push({removed:name}),removeParticipant:async(name,identity)=>log.push({identity})}});
 const svc=createRecruitment({provider,origin,mail:async m=>{deliveries.push(m);return {sent:true};},db:{query:async(_,args)=>{
  let value={};log.push(args);
  if(args[5]==="joinCall")value={room,until:new Date(Date.now()+300000).toISOString()};
  if(args[1]==="callGuard")value={allowed};
  if(args[5]==="endCall")value={closeRoom:room};
  if(args[1]==="mail"&&args[5]==="claim"&&mailItem){value=mailItem;mailItem=null;}
  return {rows:[{value}]};
 }}});
 return {svc,log,rooms,room,deliveries};
}
test("Applicant room capped at two with short token",async()=>{
 const {svc,log,rooms}=mock();const v=await svc.call("student",join,student);
 assert.equal(v.connection.token,"short-token");assert.equal(rooms[0].maxParticipants,2);
 assert.equal(log[1].userId,"candidate");assert.equal(log[1].ttl,"45s");
 assert.equal(log[0][2],9);assert.equal(log.at(-1)[1],"callGuard");
});
test("Team token bound to recruiter",async()=>{
 const {svc,log}=mock();await svc.call("employer",{...join,session});assert.equal(log[1].userId,"recruiter");
});
test("Revoked during issuance fails closed",async()=>{
 const {svc,log}=mock(false);await assert.rejects(svc.call("student",join,student));assert.ok(log.at(-1).removed);
});
test("Remove other identities, ignore foreign rooms",async()=>{
 const {svc,rooms,log}=mock();await svc.call("student",join,student);
 await svc.guardVerifiedEvent({event:"participant_joined",room:rooms[0],participant:{identity:"third"}});
 assert.equal(log.at(-1).identity,"third");const n=log.length;
 await svc.guardVerifiedEvent({event:"participant_joined",room:{name:"hiring-interview-other-"+randomUUID()}});
 assert.equal(log.length,n);
});
test("End deletes room",async()=>{
 const {svc,log,room}=mock();const result=await svc.call("school",{...join,session,op:"endCall"});
 assert.equal(result.closed,true);assert.ok(log.at(-1).removed.endsWith(room));
});
for(const [kind,team,path] of [["call_student_offer","company","/jobs?applications=1"],["chat_team_note","school","/institutions/dashboard"],["call_team_accept","company","/employers"],["call_student_reminder","school","/jobs?applications=1"]]){
 test("Notification routing "+kind,async()=>{
  const {svc,deliveries}=mock(true,{id,lease:randomUUID(),kind,team,to:"example@example.org"});
  await svc.tick();assert.equal(deliveries.length,1);assert.ok(deliveries[0].text.includes(origin+path));assert.ok(!deliveries[0].html.includes(id));
 });
}
