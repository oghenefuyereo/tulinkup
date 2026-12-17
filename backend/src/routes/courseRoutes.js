"use strict";
const {actor,CourseError,mapCourseError}=require("../services/courseDraftService");

function createCourseRateLimiter({now=Date.now,maxActors=10000}={}) {
  const states=new Map();
  return (req,res,next)=>{
    try {
      const id=actor(req.user),time=now();
      let state=states.get(id);
      if(!state||time-state.since>=60000){
        if(!state&&states.size>=maxActors){
          for(const [key,value] of states)if(time-value.since>=60000)states.delete(key);
          if(states.size>=maxActors)throw new CourseError(429,"Too many course requests. Try again shortly.");
        }
        state={since:time,reads:0,writes:0};states.set(id,state);
      }
      const read=req.method==="GET";
      if(++state[read?"reads":"writes"]>(read?60:20))throw new CourseError(429,"Too many course requests. Try again shortly.");
      return next();
    }catch(error){
      const fault=mapCourseError(error);
      if(fault.status===429)res.set("Retry-After","60");
      return res.status(fault.status).json({success:false,message:fault.message});
    }
  };
}
function createCourseRoutes({service,protect,router=null,enabled=()=>process.env.COURSES_ENABLED==="true",limiter=createCourseRateLimiter()}) {
  if(typeof protect!=="function")throw new TypeError("Authentication middleware required.");
  const out=router||require("express").Router();
  out.use((req,res,next)=>{
    res.set("Cache-Control","private, no-store");
    if(!enabled())return res.status(404).json({success:false,message:"Courses are not available."});
    return next();
  });
  out.use(protect);
  out.use(limiter);
  const handle=(fn,status=200)=>async(req,res)=>{
    try {return res.status(status).json({success:true,...await fn(req)});}
    catch(error){
      const fault=mapCourseError(error);
      if(fault.status>=500)console.error("Course API request unavailable.");
      return res.status(fault.status).json({success:false,message:fault.message});
    }
  };
  out.get("/",handle(r=>service.workspace(r.user,r.query)));
  out.post("/",handle(async r=>({course:await service.create(r.user,r.body)}),201));
  out.patch("/:courseId",handle(async r=>({course:await service.update(r.user,r.params.courseId,r.body)})));
  out.patch("/:courseId/status",handle(async r=>({course:await service.setStatus(r.user,r.params.courseId,r.body)})));
  return out;
}
module.exports={createCourseRoutes,createCourseRateLimiter};
