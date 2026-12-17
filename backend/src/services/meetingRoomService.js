"use strict";

const {
  MeetingError, validId, uuid, meetingActor, empty, executeMeetingRpc
} = require("./meetingsService");

function meetingsEnabled(env = process.env) { return env.MEETINGS_ENABLED === "true"; }
function meetingRoomNamespace(env = process.env) {
  const value = env.MEETINGS_ROOM_NAMESPACE;
  return typeof value === "string" && /^[a-z][a-z0-9-]{2,30}$/.test(value) ? value : null;
}
function meetingVideoEnabled(env = process.env) {
  return meetingsEnabled(env) && env.MEETINGS_VIDEO_ENABLED === "true" && !!meetingRoomNamespace(env);
}
function roomName(id, namespace) {
  if (!namespace || !/^[a-z][a-z0-9-]{2,30}$/.test(namespace))
    throw new MeetingError(503,"Meeting video configuration is unavailable.");
  return "tulinkup-meeting-" + namespace + "-" + uuid(id);
}
function meetingFromRoom(name,namespace) {
  if (!namespace || typeof name !== "string") return null;
  const prefix = "tulinkup-meeting-" + namespace + "-";
  if (!name.startsWith(prefix)) return null;
  try { return uuid(name.slice(prefix.length)); } catch { return null; }
}
function requireVideo(enabled) {
  if (!enabled()) throw new MeetingError(503,"Meeting video is not enabled.");
}

function createMeetingRoomService({ database, transact, livekit = null,
  courseScope=null, namespace = meetingRoomNamespace(), enabled = meetingVideoEnabled }) {
  const provider = () => livekit || require("../config/livekit");
  const lockRoom = (client,id) => client.query(
    "SELECT pg_advisory_xact_lock(hashtextextended('meeting-room:' || $1::text,0))",[id]);
  function verifyRoom(data,id) {
    if (data?.meetingId !== id || !["scheduled","live","ending","completed","cancelled","expired"].includes(data.status)
        || !Number.isInteger(data.maxParticipants) || data.maxParticipants<2 || data.maxParticipants>25) {
      throw new MeetingError(503,"Unable to verify meeting room.");
    }
    return data;
  }
  function visible(data) {
    const {participantName, ...publicRoom} = data;
    return publicRoom;
  }
  async function authorized(client,actor,id) {
    const result = await client.query("SELECT public.meeting_room_authorized($1::bigint,$2::uuid) AS allowed",[actor,id]);
    return result.rows?.[0]?.allowed === true;
  }
  async function ensureRoom(service,name,capacity) {
    let rooms = await service.listRooms([name]);
    if (!rooms.some(room => room.name===name)) {
      try { await service.createRoom({name,emptyTimeout:60,maxParticipants:capacity}); }
      catch (error) {
        rooms = await service.listRooms([name]);
        if (!rooms.some(room=>room.name===name)) throw error;
      }
    }
    rooms = await service.listRooms([name]);
    const room = rooms.find(r=>r.name===name);
    if (!room || Number(room.maxParticipants)!==capacity) throw new Error("Unexpected room capacity.");
  }
  async function connect(user,idValue,action,body) {
    empty(body); requireVideo(enabled);
    const actor=meetingActor(user), id=uuid(idValue), name=roomName(id,namespace);
    return transact(async client => {
      await lockRoom(client,id);
      const data=verifyRoom(await executeMeetingRpc(client,"room",[actor,id,action]),id);
      if (data.status!=="live" || data.canJoin!==true || typeof data.participantName!=="string")
        throw new MeetingError(409,"Meeting cannot be joined now.");
      requireVideo(enabled);
      const config=provider();
      await ensureRoom(config.roomService,name,data.maxParticipants);
      const token=await config.generateLiveKitToken({roomName:name,userId:actor,fullName:data.participantName});
      if (typeof token!=="string" || !token || typeof config.LIVEKIT_URL!=="string" ||
          !await authorized(client,actor,id) || !enabled())
        throw new MeetingError(409,"Meeting access is unavailable.");
      // transact commits before returning the token to the HTTP handler.
      return {room:visible(data),connection:{url:config.LIVEKIT_URL,token}};
    });
  }
  async function remove(service,name,identity) {
    try {
      await service.removeParticipant(name,identity,{revokeTokenTs:BigInt(Math.floor(Date.now()/1000)+1)});
    } catch (error) {
      const rooms=await service.listRooms([name]);
      if (rooms.some(r=>r.name===name)) {
        const participants=await service.listParticipants(name);
        if (participants.some(p=>p.identity===identity)) throw error;
      }
    }
  }
  async function setCourseScope(client){
    if(courseScope)await client.query("SELECT set_config('tulinkup.course_scope',$1,true)",[courseScope]);
  }
  async function attendance(client,id,ids){
    if(!courseScope||!ids.length)return;
    // A transient attendance failure must not eject an authorized participant.
    await client.query("SAVEPOINT course_attendance");
    try {
      await client.query("SELECT public.course_record_attendance($1::uuid,$2::bigint[],$3::text)",[id,ids,courseScope]);
    } catch {
      await client.query("ROLLBACK TO SAVEPOINT course_attendance");
      console.warn("Attendance write failed. The next active room check will retry.");
    }
    await client.query("RELEASE SAVEPOINT course_attendance");
  }
  async function reconcile(idValue) {
    const id=uuid(idValue),name=roomName(id,namespace);
    return transact(async client=>{
      await lockRoom(client,id);
      await setCourseScope(client);
      const read=async finish=>{
        const {rows}=await client.query(
          "SELECT public.meeting_room_reconcile($1::uuid,$2::boolean,$3::boolean) AS result",
          [id,enabled(),finish]);
        const data=rows?.[0]?.result;
        if(data?.meetingId!==id || typeof data.shouldClose!=="boolean" ||
           !Array.isArray(data.allowedIds) || !data.allowedIds.every(x=>validId(x)===x))
          throw new Error("Invalid room reconciliation.");
        return data;
      };
      const state=await read(false);
      const service=provider().roomService;
      const rooms=await service.listRooms([name]);
      if (rooms.some(r=>r.name===name)) {
        const participants=await service.listParticipants(name);
        const allowed=new Set(state.allowedIds);
        if(!state.shouldClose)await attendance(client,id,participants.filter(p=>allowed.has(p.identity)&&Number(p.state)===2).map(p=>p.identity));
        for (const p of participants) {
          if (typeof p.identity==="string" && (state.shouldClose || !allowed.has(p.identity))) {
            if (state.shouldClose) {
              // Deletion is the authoritative close, even if individual
              // revocation is not available for a disconnected participant.
              try { await remove(service,name,p.identity); } catch { /* delete below */ }
            } else await remove(service,name,p.identity);
          }
        }
        if (state.shouldClose) {
          try { await service.deleteRoom(name); }
          catch (error) {
            if ((await service.listRooms([name])).some(r=>r.name===name)) throw error;
          }
          if ((await service.listRooms([name])).some(r=>r.name===name))
            throw new Error("Meeting room closure not verified.");
        }
      }
      return state.status==="ending" ? read(true) : state;
    },{notify:false});
  }
  async function end(user,idValue,body) {
    empty(body); requireVideo(enabled);
    const actor=meetingActor(user),id=uuid(idValue);
    // Persist 'ending' first. Failed provider cleanup never reopens token access.
    const data=await transact(async client=>{
      await lockRoom(client,id);
      return verifyRoom(await executeMeetingRpc(client,"room",[actor,id,"end"]),id);
    });
    if(data.status==="completed") return {room:visible(data)};
    await reconcile(id);
    const final=await transact(client=>executeMeetingRpc(client,"room",[actor,id,"status"]));
    return {room:visible(verifyRoom(final,id))};
  }
  async function guardVerifiedEvent(event) {
    const id=meetingFromRoom(event?.room?.name,namespace);
    if(!id || event.event!=="participant_joined") return;
    const identity=event.participant?.identity;
    if(typeof identity!=="string" || !identity) return;
    const name=roomName(id,namespace);
    try {
      await transact(async client=>{
        await lockRoom(client,id);
        await setCourseScope(client);
        let allowed=false;
        if(enabled() && validId(identity)) {
          allowed=await authorized(client,identity,id);
        }
        if(!allowed) await remove(provider().roomService,name,identity);
        else await attendance(client,id,[identity]);
      },{notify:false});
    } catch {
      // Authorization cannot be confirmed. Prefer ejecting a legitimate
      // participant (who can request a fresh token later) over leaving an
      // unverifiable connection in the room.
      await remove(provider().roomService,name,identity);
    }
  }
  async function runCleanup() {
    if(!namespace) return;
    const result=await database.query("SELECT meeting_id FROM public.meeting_room_cleanup_candidates()");
    const ids=new Set();
    for(const row of result.rows ?? []) {
      try { ids.add(uuid(row.meeting_id)); } catch { /* invalid data cannot select a room */ }
    }
    try {
      for(const room of await provider().roomService.listRooms()) {
        const id=meetingFromRoom(room.name,namespace);
        if(id) ids.add(id);
      }
    } catch { console.warn("Meeting room inventory unavailable."); }
    for(const id of ids) {
      try { await reconcile(id); }
      catch { console.error("Meeting room cleanup will retry."); }
    }
  }
  return {
    status(user,idValue) {
      requireVideo(enabled);
      const actor=meetingActor(user),id=uuid(idValue);
      return transact(async client=>({room:visible(verifyRoom(await executeMeetingRpc(client,"room",[actor,id,"status"]),id))}));
    },
    start:(u,m,b)=>connect(u,m,"start",b),
    join:(u,m,b)=>connect(u,m,"join",b),
    end,reconcile,runCleanup,guardVerifiedEvent,
  };
}

function createMeetingRoomWorker({roomService,namespace=meetingRoomNamespace(),intervalMs=15000}) {
  let timer=null,pending=null;
  function tick() {
    if(pending) return;
    pending=roomService.runCleanup().catch(()=>console.error("Meeting room worker will retry."))
      .finally(()=>{pending=null;});
  }
  return {
    start() {
      if(!namespace || timer) return;
      timer=setInterval(tick,intervalMs); timer.unref?.(); tick();
      console.log("Meeting room cleanup worker started.");
    },
    async stop() { if(timer)clearInterval(timer);timer=null;await pending; },
  };
}

module.exports={meetingsEnabled,meetingRoomNamespace,meetingVideoEnabled,roomName,meetingFromRoom,createMeetingRoomService,createMeetingRoomWorker};
