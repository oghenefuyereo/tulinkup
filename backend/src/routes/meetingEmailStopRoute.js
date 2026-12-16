"use strict";
const {mapMeetingError}=require("../services/meetingsService");
// Public possession-based opt-out, not authorization to join. The token is
// 256-bit random and never accepted in the request URL. Bound total traffic.
function createMeetingEmailStopHandler({service,now=Date.now,maxRequests=120}){
  let start=0,count=0;
  return async(req,res)=>{
    res.set("Cache-Control","private, no-store");
    const t=now();
    if(t-start>=60000){start=t;count=0;}
    if(++count>maxRequests){res.set("Retry-After","60");return res.status(429).json({success:false,message:"Please try again shortly."});}
    try{await service.stopInvitation(req.body);return res.json({success:true,processed:true});}
    catch(error){const fault=mapMeetingError(error);return res.status(fault.status).json({success:false,message:fault.message});}
  };
}
module.exports={createMeetingEmailStopHandler};
