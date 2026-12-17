const test=require("node:test");
const assert=require("node:assert/strict");
const {sessionArgs,liveStatement}=require("../../src/services/courseLive");
const {roomName,createMeetingRoomService}=require("../../src/services/meetingRoomService");
const id="12345678-abcd-4f00-8aaa-0123456789ab",scope="https://fixture.invalid";
const tutor={userId:9,role:"tutor"},body={lessonId:id,revision:1,startsAt:"2027-02-15T09:00:00.000Z",minutes:60};
test("Scheduling binds actor and scope",()=>assert.deepEqual(sessionArgs(tutor,id,scope,body),["9",id,scope,1,id,body.startsAt,60]));
test("Cannot schedule as learner",()=>assert.throws(()=>sessionArgs({...tutor,role:"student"},id,scope,body)));
test("Can remove a draft session",()=>assert.deepEqual(sessionArgs(tutor,id,scope,{...body,minutes:null,startsAt:null}).slice(-2),[null,null]));
for(const change of [{minutes:14},{minutes:121},{minutes:"60"},{minutes:null},{startsAt:null},{startsAt:"2027-02-30T09:00:00.000Z"},{startsAt:"09:00"},{scope},{actor:7},{revision:0}]){
 test("Invalid session "+JSON.stringify(change),()=>assert.throws(()=>sessionArgs(tutor,id,scope,{...body,...change})));
}
for(const op of ["publication","enrol"])test(op+" uses server readiness",()=>{
 for(const flag of [true,false])assert.ok(liveStatement(op,"SELECT test()",()=>flag).includes("'"+flag+"',true)) SELECT test() FROM flags"));
});
test("Regular reads use original SQL",()=>assert.equal(liveStatement("study","sql"),"sql"));
function fixture(allowed){
 const calls=[],removed=[],name=roomName(id,"staging");
 const client={async query(q,args){
   if(q.includes("course_record_attendance"))calls.push(args);
   return {rows:[{allowed,result:{meetingId:id,status:"live",shouldClose:false,allowedIds:["8","9"]}}]};
 }};
 const roomService={async listRooms(){return [{name}]},async listParticipants(){return [{identity:"8",state:2},{identity:"9",state:0},{identity:"7",state:2}]},async removeParticipant(_,identity){removed.push(identity)}};
 const svc=createMeetingRoomService({namespace:"staging",courseScope:scope,enabled:()=>true,transact:fn=>fn(client),livekit:{roomService}});
 return {svc,calls,removed,event:{event:"participant_joined",room:{name},participant:{identity:"8"}}};
}
test("Verified join records authorized attendance",async()=>{
 const {svc,calls,event}=fixture(true);
 await svc.guardVerifiedEvent(event);assert.deepEqual(calls,[[id,["8"],scope]]);
});
test("Unauthorized participant removed without attendance",async()=>{
 const {svc,calls,event,removed}=fixture(false);
 await svc.guardVerifiedEvent(event);assert.deepEqual(calls,[]);assert.deepEqual(removed,["8"]);
});
test("No attendance for other events or other environment",async()=>{
 const {svc,calls,event}=fixture(true);
 await svc.guardVerifiedEvent({...event,event:"participant_left"});
 await svc.guardVerifiedEvent({...event,room:{name:roomName(id,"production")}});
 assert.deepEqual(calls,[]);
});
test("Reconciliation records active authorized users only",async()=>{
 const {svc,calls,removed}=fixture(true);
 await svc.reconcile(id);assert.deepEqual(calls,[[id,["8"],scope]]);assert.deepEqual(removed,["7"]);
});
