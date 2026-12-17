"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {randomUUID}=require("node:crypto");
const {guestPath,guestId,createDemos,input,message}=require("../../src/services/institutionDemos");
const origin="https://test.invalid",key=()=>"c".repeat(64),app=randomUUID(),slot=randomUUID();
const access=guestPath(origin,app,key()).split("=")[1];
const staff={role:"admin",userId:"14",sessionVersion:1,sessionDigest:"a".repeat(64)};
test("Signed guest access identifies verified application",()=>assert.equal(guestId(origin,access,key()),app));
for(const [name,args] of Object.entries({
 scope:["https://other.invalid",access,key()],tamper:[origin,access.replace(app,slot),key()],
 expired:[origin,access,key(),Date.now()+7*86400000],secret:[origin,access,"a".repeat(64)],
 malformed:[origin,access+".",key()],configuration:[origin,access,"bad"]
}))test("Reject "+name,()=>assert.throws(()=>guestId(...args)));
for(const op of ["invite","add","withdraw","start","end","requests","history","__proto__"])
 test("Guest cannot request "+op,()=>assert.throws(()=>input({op,slot,access},false)));
test("Guest cannot forge application",()=>assert.throws(()=>input({op:"book",slot,access,application:app},false)));
test("Strict minute precision",()=>assert.throws(()=>input({op:"add",host:"2",time:"2027-01-01T10:03:21.000Z"},true)));
function mock(allowed=true){
 const calls=[],rooms=[],tokens=[],emails=[],jobs=[];
 const db={async query(sql,args){
  calls.push(args);
  const value=sql.includes("_worker")?({check:{allowed},finish:{updated:true}}[args[1]]||{}):{id:slot};
  return {rows:[{value:args[1]==="claim"?jobs.shift()||{}:value}]};
 }};
 const provider=()=>({LIVEKIT_URL:"wss://test.invalid",generateLiveKitToken:async t=>{tokens.push(t);return "signed";},
 roomService:{listRooms:async()=>rooms,createRoom:async r=>rooms.push(r),deleteRoom:async name=>rooms.splice(rooms.findIndex(r=>r.name===name),1)}});
 const service=createDemos({db,origin,key,provider,mail:async m=>{emails.push(m);return {sent:true};}});
 return {service,rooms,calls,tokens,emails,jobs};
}
test("Reservation identity comes from proof",async()=>{
 const m=mock();await m.service.guest({op:"book",slot,access});
 assert.deepEqual(m.calls[0].slice(0,7),[origin,null,null,null,app,"book",slot]);
});
test("Missing MFA context rejected before query",async()=>{
 const m=mock();await assert.rejects(m.service.admin({op:"start",slot},{...staff,sessionDigest:null}));
 assert.equal(m.calls.length,0);
});
test("Two distinct identities share one bounded room",async()=>{
 const m=mock();await m.service.admin({op:"start",slot},staff);
 await m.service.guest({op:"join",slot,access});
 assert.equal(m.rooms.length,1);assert.equal(m.rooms[0].maxParticipants,2);
 assert.deepEqual(m.tokens.map(t=>t.userId),["team","representative"]);assert.equal(m.tokens[1].ttl,"45s");
 await m.service.admin({op:"end",slot},staff);assert.equal(m.rooms.length,0);
});
test("Authorization lost during provisioning prevents token release and closes room",async()=>{
 const m=mock(false);await assert.rejects(m.service.guest({op:"join",slot,access}),{code:"P0409"});
 m.rooms.push({name:"another-service"});await m.service.tick();assert.deepEqual(m.rooms,[{name:"another-service"}]);
});
test("Worker sends stable guest reminder and dashboard link to host",async()=>{
 const m=mock(),job={id:randomUUID(),lease:randomUUID(),kind:"soon",application_id:app,issued:new Date().toISOString(),recipient:"demo@example.invalid"};
 m.jobs.push(job,{...job,id:randomUUID(),for_host:true},job);await m.service.tick();
 assert.match(m.emails[0].text,/#access=/);assert.match(m.emails[1].text,/dashboard\/admin\/demos/);
 assert.deepEqual(m.emails[0],m.emails[2]);assert.deepEqual(m.calls.at(-2),[origin,"finish",job.id,job.lease,true]);
});
test("Cancellation has no room link",()=>assert.doesNotMatch(message({kind:"cancelled"},origin,null).html,/href/));
