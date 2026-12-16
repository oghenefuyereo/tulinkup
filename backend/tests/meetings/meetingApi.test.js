"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {createMeetingsService,createMeetingTransactions,mapMeetingError,MeetingError}=require("../../src/services/meetingsService");
const {createMeetingRoutes,createMeetingRateLimiter}=require("../../src/routes/meetingRoutes");
const {createMeetingRoomService,meetingFromRoom,roomName,meetingVideoEnabled}=require("../../src/services/meetingRoomService");

const actor={userId:"9007199254740993",role:"student"};
const mid="f1cc6b30-e402-4d7a-9f58-84348b121e0c";
const avail="c2d4235d-e40c-4bc0-b2fa-913b8db98b2e";
const time="2027-01-03T15:00:00.000Z";
const namespace="staging";
function fixture() {
  const calls=[];
  const transact=async work=>work({query:async(sql,values)=>{
    calls.push({sql,values}); return {rowCount:1,rows:[{result:{meetingId:mid}}]};
  }});
  return {calls,service:createMeetingsService({transact})};
}
const methods=[
  ["list", [{filter:"upcoming",limit:"10",offset:"0"}], "meeting_list", ["upcoming",10,0]],
  ["create", [{title:" Intro ",description:"",meetingType:"scheduled",meetingMode:"one_on_one",startsAt:time,durationMinutes:30,maxParticipants:2}], "meeting_create",["Intro","","scheduled","one_on_one",time,30,2]],
  ["create", [{title:"Now",description:"",meetingType:"instant",meetingMode:"group",durationMinutes:60,maxParticipants:12}], "meeting_create",["Now","","instant","group",null,60,12]],
  ["get",[mid],"meeting_get",[mid]],
  ["update",[mid,{title:"New",description:"notes"}],"meeting_update",[mid,"New","notes"]],
  ["cancel",[mid,{}],"meeting_cancel",[mid]],
  ["participants",[mid],"meeting_list_participants",[mid]],
  ["participantStatus",[mid],"meeting_participant_status",[mid]],
  ["invite",[mid,{userId:"88"}],"meeting_invite",[mid,"88"]],
  ["respond",[mid,{action:"accept"}],"meeting_respond",[mid,"accept"]],
  ["remove",[mid,"88"],"meeting_remove_participant",[mid,"88"]],
  ["preferences",[],"meeting_get_preferences",[]],
  ["setPreferences",[{appointmentsEnabled:true,invitationPolicy:"connections",timeZone:"America/Toronto"}],"meeting_set_preferences",[true,"connections","America/Toronto"]],
  ["bookingLink",[],"meeting_get_booking_link",[]],
  ["setBookingLink",[{slug:"example-host",title:"Appointment",description:"",isEnabled:true}],"meeting_set_booking_link",["example-host","Appointment","",true]],
  ["availability",[],"meeting_list_availability",[]],
  ["createAvailability",[{dayOfWeek:1,startTime:"09:00",endTime:"10:00",isEnabled:true}],"meeting_set_availability",[null,1,"09:00","10:00",true]],
  ["updateAvailability",[avail,{dayOfWeek:1,startTime:"09:00",endTime:"10:00",isEnabled:false}],"meeting_set_availability",[avail,1,"09:00","10:00",false]],
  ["deleteAvailability",[avail],"meeting_delete_availability",[avail]],
  ["resolve",["example-host"],"meeting_resolve_booking_link",["example-host"]],
  ["slots",["example-host",{date:"2027-01-03",duration:"45"}],"meeting_list_booking_slots",["example-host","2027-01-03",45]],
  ["hostBookingPage",["88"],"meeting_get_host_booking_page",["88"]],
  ["rescheduleSlots",[mid,{date:"2027-01-03",duration:"45"}],"meeting_list_reschedule_slots",[mid,"2027-01-03",45]],
  ["rescheduleSlots",[mid,{}],"meeting_list_reschedule_slots",[mid,null,30]],
  ["book",["example-host",{hostId:"88",startsAt:time,durationMinutes:30}],"meeting_book_appointment",["example-host","88",time,30]],
  ["reschedule",[mid,{startsAt:time,durationMinutes:45}],"meeting_reschedule_appointment",[mid,time,45]],
  ["cancelAppointment",[mid,{}],"meeting_cancel_appointment",[mid]],
];
for(const [method,args,rpc,values] of methods) {
  test("RPC "+method+" maps authenticated identity and parameterized values",async()=>{
    const {calls,service}=fixture();
    await service[method](actor,...args);
    assert.equal(calls.length,1);
    assert.ok(calls[0].sql.startsWith("SELECT public."+rpc+"("));
    assert.deepEqual(calls[0].values,[actor.userId,...values]);
  });
}
const invalid=[
  ["list",[{limit:["1","50"]}]],
  ["list",[{offset:"10001"}]],
  ["list",[{userId:"7"}]],
  ["create",[{title:"Bad",description:"",meetingType:"appointment",meetingMode:"one_on_one",durationMinutes:30,maxParticipants:2}]],
  ["create",[{title:"Bad",description:"",meetingType:"instant",meetingMode:"group",durationMinutes:30,maxParticipants:2}]],
  ["create",[{title:"Bad",description:"",meetingType:"instant",meetingMode:"one_on_one",startsAt:time,durationMinutes:30,maxParticipants:2}]],
  ["get",["not-a-uuid"]],
  ["invite",[mid,{userId:9007199254740993}]],
  ["invite",[mid,{userId:"2",actorId:"3"}]],
  ["setPreferences",[{appointmentsEnabled:"true",invitationPolicy:"everyone",timeZone:"UTC"}]],
  ["setBookingLink",[{slug:"../admin",title:"Bad",description:"",isEnabled:true}]],
  ["createAvailability",[{dayOfWeek:2,startTime:"09:01",endTime:"10:00",isEnabled:true}]],
  ["slots",["example-host",{date:"2027-02-30",duration:"30"}]],
  ["slots",["example-host",{date:"2027-01-01",duration:"17"}]],
  ["book",["example-host",{hostId:"2",startsAt:time,durationMinutes:17}]],
  ["book",["example-host",{hostId:"2",startsAt:time,durationMinutes:30,actorId:"1"}]],
  ["reschedule",[mid,{startsAt:"tomorrow",durationMinutes:30}]],
  ["cancelAppointment",[mid,{hostId:"2"}]],
];
for(const [method,args] of invalid) test("Reject malformed "+method+" without SQL",async()=>{
  const {calls,service}=fixture();
  await assert.rejects(async()=>service[method](actor,...args),{status:400});
  assert.equal(calls.length,0);
});
test("Admin and invalid actor never reach database",async()=>{
  const {calls,service}=fixture();
  await assert.rejects(async()=>service.get({userId:"1",role:"admin"},mid),{status:403});
  await assert.rejects(async()=>service.get({role:"student",userId:"9223372036854775808"},mid),{status:403});
  assert.equal(calls.length,0);
});
test("Unknown database errors do not reveal details",()=>{
  assert.equal(mapMeetingError({code:"XX999",message:"private SQL"}).message,"Meetings are temporarily unavailable.");
  assert.equal(mapMeetingError({code:"P0409"}).status,409);
  assert.equal(mapMeetingError({code:"P0429"}).status,429);
});
test("Transaction configures notification scope then commits and releases",async()=>{
  const calls=[],client={query:async(sql,p)=>calls.push([sql,p])};
  const transactions={
    beginBookingTransaction:async()=>{calls.push("begin");return client;},
    commitBookingTransaction:async()=>calls.push("commit"),
    abortBookingTransaction:async()=>calls.push("rollback"),
    releaseBookingTransaction:()=>calls.push("release"),
  };
  const transact=createMeetingTransactions({database:{},transactions,scope:"https://example.invalid"});
  assert.equal(await transact(async()=>{calls.push("work");return "ok"}),"ok");
  assert.deepEqual(calls,["begin",["SELECT set_config('tulinkup.meeting_notification_scope',$1,true)",["https://example.invalid"]],"work","commit","release"]);
});
test("Transaction aborts and releases when operation fails",async()=>{
  const calls=[],client={query:async()=>{}};
  const transactions={
    beginBookingTransaction:async()=>client,commitBookingTransaction:async()=>calls.push("commit"),
    abortBookingTransaction:async()=>calls.push("abort"),releaseBookingTransaction:()=>calls.push("release"),
  };
  const transact=createMeetingTransactions({database:{},transactions,scope:"https://example.invalid"});
  await assert.rejects(transact(async()=>{throw Object.assign(new Error("private"),{code:"P0409"});}),{status:409});
  assert.deepEqual(calls,["abort","release"]);
});
test("Route factory installs auth before all meeting operations and endpoint count",()=>{
  const uses=[],registered=[];
  const router={use:f=>uses.push(f)};
  for(const verb of ["get","post","put","patch","delete"])router[verb]=(path,fn)=>registered.push([verb,path,fn]);
  const protect=()=>{},limiter=()=>{};
  createMeetingRoutes({service:{},rooms:{},protect,limiter,router,enabled:()=>false});
  assert.equal(uses[1],protect);assert.equal(uses[2],limiter);
  assert.equal(registered.length,33);
  const res={set(){},status(code){assert.equal(code,404);return this},json(){}};
  uses[0]({},res,()=>assert.fail("Feature disabled but next called"));
});
test("Rate limiter counts failures and resets",()=>{
  let now=0,passed=0,rejected=0;
  const limiter=createMeetingRateLimiter({now:()=>now});
  const req={method:"POST",user:actor};
  const res={set(){},status(n){assert.equal(n,429);rejected++;return this},json(){}};
  for(let i=0;i<41;i++)limiter(req,res,()=>passed++);
  assert.equal(passed,40);assert.equal(rejected,1);
  now=60000;limiter(req,res,()=>passed++);assert.equal(passed,41);
});

function roomFixture({allowed=true,state="live",capacity=2,deleteFails=false}={}) {
  const calls=[],name=roomName(mid,namespace);
  let rooms=[],status=state,hasParticipant=true;
  const database={query:async()=>({rows:[{meeting_id:mid}]})};
  const transact=async fn=>fn({query:async(sql,values)=>{
    calls.push([sql,values]);
    if(sql.includes("pg_advisory"))return {};
    if(sql.includes("meeting_room_authorized"))return {rows:[{allowed}]};
    if(sql.includes("meeting_room_reconcile")) {
      if(values[2] && status==="ending")status="completed";
      return {rows:[{result:{meetingId:mid,status,shouldClose:status!=="live",allowedIds:allowed?[actor.userId]:[]}}]};
    }
    if(values[2]==="end")status="ending";
    return {rowCount:1,rows:[{result:{meetingId:mid,status,maxParticipants:capacity,canJoin:allowed,participantName:"Fixture"}}]};
  }});
  const provider={
    LIVEKIT_URL:"wss://example.invalid",
    generateLiveKitToken:async value=>{calls.push(["sign",value]);return "fixture-token";},
    roomService:{
      listRooms:async()=>rooms,
      createRoom:async options=>{calls.push(["create",options]);rooms=[{name,maxParticipants:options.maxParticipants}];},
      listParticipants:async()=>hasParticipant?[{identity:actor.userId}]:[],
      removeParticipant:async(n,i)=>{calls.push(["remove",n,i]);hasParticipant=false;},
      deleteRoom:async n=>{calls.push(["delete",n]);if(deleteFails)throw Error("provider");rooms=[];},
    },
  };
  const service=createMeetingRoomService({database,transact,livekit:provider,namespace,enabled:()=>true});
  return {service,calls,provider,room:()=>{rooms=[{name,maxParticipants:capacity}];},name};
}
test("Video flag requires a valid separate namespace",()=>{
  assert.equal(meetingVideoEnabled({MEETINGS_ENABLED:"true",MEETINGS_VIDEO_ENABLED:"true",MEETINGS_ROOM_NAMESPACE:"stag"}),true);
  assert.equal(meetingVideoEnabled({MEETINGS_ENABLED:"true",MEETINGS_VIDEO_ENABLED:"true",MEETINGS_ROOM_NAMESPACE:"../"}),false);
  assert.equal(meetingFromRoom(roomName(mid,namespace),"production"),null);
  assert.equal(meetingFromRoom("campus-volunteer-staging-"+mid,namespace),null);
});
test("Room start uses fixed namespace, verified capacity and authenticated identity",async()=>{
  const {service,calls,name}=roomFixture();
  const result=await service.start(actor,mid,{});
  assert.deepEqual(result.connection,{url:"wss://example.invalid",token:"fixture-token"});
  assert.equal(result.room.participantName,undefined);
  assert.deepEqual(calls.find(c=>c[0]==="create")[1],{name,emptyTimeout:60,maxParticipants:2});
  assert.deepEqual(calls.find(c=>c[0]==="sign")[1],{roomName:name,userId:actor.userId,fullName:"Fixture"});
  assert.ok(calls.at(-1)[0].includes("meeting_room_authorized"));
});
test("Denied room join returns no token and never creates provider room",async()=>{
  const {service,calls}=roomFixture({allowed:false});
  await assert.rejects(service.join(actor,mid,{}),{status:409});
  assert.ok(!calls.some(c=>c[0]==="create"||c[0]==="sign"));
});
test("Ending room closes provider before completion",async()=>{
  const {service,calls,room}=roomFixture({state:"ending"});room();
  const result=await service.reconcile(mid);
  assert.equal(result.status,"completed");
  const deleteIndex=calls.findIndex(c=>c[0]==="delete");
  const finishIndex=calls.findIndex(c=>c[0].includes("meeting_room_reconcile")&&c[1][2]===true);
  assert.ok(deleteIndex>=0&&finishIndex>deleteIndex);
});
test("Failed room deletion never advances completion",async()=>{
  const {service,calls,room}=roomFixture({state:"ending",deleteFails:true});room();
  await assert.rejects(service.reconcile(mid));
  assert.ok(!calls.some(c=>c[0].includes("meeting_room_reconcile")&&c[1][2]===true));
});
test("Unauthorized verified join is removed, other namespaces ignored",async()=>{
  const {service,calls,name,room}=roomFixture({allowed:false});room();
  await service.guardVerifiedEvent({event:"participant_joined",room:{name:"campus-volunteer-x"} ,participant:{identity:actor.userId}});
  assert.equal(calls.length,0);
  await service.guardVerifiedEvent({event:"participant_joined",room:{name},participant:{identity:actor.userId}});
  assert.ok(calls.some(c=>c[0]==="remove"));
});

test("notification transactions advertise cancellation email support only when notifications are enabled",async()=>{
  const calls=[],client={query:async(sql,p)=>calls.push([sql,p])};
  const transactions={beginBookingTransaction:async()=>client,commitBookingTransaction:async()=>{},abortBookingTransaction:async()=>{},releaseBookingTransaction:()=>{}};
  const transact=createMeetingTransactions({database:{},transactions,scope:"https://example.invalid",notificationsEnabled:()=>true});
  await transact(async()=>"ok");
  assert.equal(calls.length,2);assert.match(calls[1][0],/meeting_notifications_enabled/);assert.match(calls[1][0],/meeting_cancellation_notices_enabled/);
  calls.length=0;await transact(async()=>"ok",{notify:false});assert.equal(calls.length,0);
});
