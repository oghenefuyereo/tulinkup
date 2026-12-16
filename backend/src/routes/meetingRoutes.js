"use strict";

const {MeetingError,mapMeetingError,meetingActor}=require("../services/meetingsService");
const {meetingsEnabled}=require("../services/meetingRoomService");

// Failed database requests roll back database rate counters. This bounded,
// process-local limiter also counts rejected API attempts. DB rate limits
// remain authoritative across multiple instances for successful operations.
function createMeetingRateLimiter({now=Date.now,maxActors=10000}={}) {
  const actors=new Map();
  return (req,res,next)=>{
    try {
      const actor=meetingActor(req.user), timestamp=now();
      let state=actors.get(actor);
      if(!state || timestamp-state.since>=60000) {
        if(!state && actors.size>=maxActors) {
          for(const [key,item] of actors) if(timestamp-item.since>=60000) actors.delete(key);
          if(actors.size>=maxActors) throw new MeetingError(429,"Meeting request limit reached.");
        }
        state={since:timestamp,read:0,write:0};
        actors.set(actor,state);
      }
      const kind=req.method==="GET"?"read":"write";
      if(++state[kind]>(kind==="read"?100:40)) throw new MeetingError(429,"Meeting request limit reached.");
      next();
    } catch(error) {
      const fault=mapMeetingError(error);
      if(fault.status===429)res.set("Retry-After","60");
      return res.status(fault.status).json({success:false,message:fault.message});
    }
  };
}

function createMeetingRoutes({service,rooms,invitations,protect,router=null,enabled=meetingsEnabled,limiter=createMeetingRateLimiter()}) {
  if(typeof protect!=="function")throw new TypeError("Authentication middleware required.");
  const out=router||require("express").Router();
  out.use((req,res,next)=>{
    res.set("Cache-Control","private, no-store");
    if(!enabled())return res.status(404).json({success:false,message:"Meetings are not available."});
    next();
  });
  out.use(protect);
  out.use(limiter);
  const handle=(operation,status=200)=>async(req,res)=>{
    try {
      const result=await operation(req);
      return res.status(status).json({success:true,...result});
    } catch(error) {
      const fault=mapMeetingError(error);
      if(fault.status===429)res.set("Retry-After","60");
      if(fault.status>=500)console.error("Meeting API request unavailable.");
      return res.status(fault.status).json({success:false,message:fault.message,...(fault.code==="BOOKING_COMMIT_UNCERTAIN"?{code:fault.code}:{})});
    }
  };
  const u=r=>r.user,m=r=>r.params.meetingId,b=r=>r.body;
  out.get("/",handle(r=>service.list(u(r),r.query)));
  out.post("/",handle(async r=>({meeting:await service.create(u(r),b(r))}),201));
  out.get("/preferences",handle(async r=>({preferences:await service.preferences(u(r))})));
  out.put("/preferences",handle(async r=>({preferences:await service.setPreferences(u(r),b(r))})));
  out.get("/booking-link",handle(r=>service.bookingLink(u(r))));
  out.put("/booking-link",handle(r=>service.setBookingLink(u(r),b(r))));
  out.get("/availability",handle(r=>service.availability(u(r))));
  out.post("/availability",handle(r=>service.createAvailability(u(r),b(r)),201));
  out.put("/availability/:availabilityId",handle(r=>service.updateAvailability(u(r),r.params.availabilityId,b(r))));
  out.delete("/availability/:availabilityId",handle(r=>service.deleteAvailability(u(r),r.params.availabilityId)));
  out.get("/book/:slug",handle(r=>service.resolve(u(r),r.params.slug)));
  out.get("/book/:slug/slots",handle(r=>service.slots(u(r),r.params.slug,r.query)));
  out.post("/book/:slug/appointments",handle(async r=>({meeting:await service.book(u(r),r.params.slug,b(r))}),201));
  out.get("/hosts/:hostId/booking-page",handle(r=>service.hostBookingPage(u(r),r.params.hostId)));
  const inviteService=()=>{if(!invitations)throw new MeetingError(404,"Meeting invitations are not available.");return invitations;};
  out.post("/invitation-links/redeem",handle(r=>inviteService().redeem(u(r),b(r))));
  out.get("/:meetingId/invitation-links",handle(r=>inviteService().list(u(r),m(r))));
  out.post("/:meetingId/invitation-links",handle(r=>inviteService().create(u(r),m(r),b(r)),201));
  out.delete("/:meetingId/invitation-links/:invitationId",handle(r=>inviteService().revoke(u(r),m(r),r.params.invitationId,b(r))));
  out.get("/:meetingId/reschedule-slots",handle(r=>service.rescheduleSlots(u(r),m(r),r.query)));
  out.get("/:meetingId",handle(async r=>({meeting:await service.get(u(r),m(r))})));
  out.patch("/:meetingId",handle(async r=>({meeting:await service.update(u(r),m(r),b(r))})));
  out.post("/:meetingId/cancel",handle(async r=>({meeting:await service.cancel(u(r),m(r),b(r))})));
  out.get("/:meetingId/participants",handle(r=>service.participants(u(r),m(r))));
  out.get("/:meetingId/participant-status",handle(r=>service.participantStatus(u(r),m(r))));
  out.post("/:meetingId/participants",handle(r=>service.invite(u(r),m(r),b(r)),201));
  out.post("/:meetingId/respond",handle(r=>service.respond(u(r),m(r),b(r))));
  out.delete("/:meetingId/participants/:userId",handle(r=>service.remove(u(r),m(r),r.params.userId)));
  out.post("/:meetingId/reschedule",handle(async r=>({meeting:await service.reschedule(u(r),m(r),b(r))})));
  out.post("/:meetingId/appointment-cancel",handle(async r=>({meeting:await service.cancelAppointment(u(r),m(r),b(r))})));
  out.get("/:meetingId/room",handle(r=>rooms.status(u(r),m(r))));
  out.post("/:meetingId/room/start",handle(r=>rooms.start(u(r),m(r),b(r))));
  out.post("/:meetingId/room/join",handle(r=>rooms.join(u(r),m(r),b(r))));
  out.post("/:meetingId/room/end",handle(r=>rooms.end(u(r),m(r),b(r))));
  return out;
}

module.exports={createMeetingRoutes,createMeetingRateLimiter};
