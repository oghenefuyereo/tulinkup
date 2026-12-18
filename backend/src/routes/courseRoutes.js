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
function createCourseRoutes({service,content=null,rawPdf=null,protect,router=null,enabled=()=>process.env.COURSES_ENABLED==="true",limiter=createCourseRateLimiter()}) {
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
  if(content){
    if(typeof rawPdf!=="function")throw new TypeError("PDF parser required.");
    out.post("/:courseId/lessons/:lessonId/activity",handle(r=>content.activity(r.user,r.params.courseId,r.params.lessonId,r.body)));
    out.post("/:courseId/lessons/:lessonId/submit-quiz",handle(r=>content.submitQuiz(r.user,r.params.courseId,r.params.lessonId,r.body)));
    out.get("/catalog",handle(r=>content.catalog(r.user,r.query)));
    out.get("/:courseId/overview",handle(r=>content.overview(r.user,r.params.courseId)));
    out.post("/:courseId/publication",handle(r=>content.publication(r.user,r.params.courseId,r.body)));
    out.post("/:courseId/enrol",handle(r=>content.enrol(r.user,r.params.courseId,r.body)));
    out.post("/:courseId/study",handle(r=>content.study(r.user,r.params.courseId,r.body)));
    out.post("/:courseId/lessons/:lessonId/media/:mediaId/learning",handle(r=>content.videoLearning(r.user,r.params.courseId,r.params.lessonId,r.params.mediaId,r.body)));
    out.get("/:courseId/study/:lessonId/media/:mediaId",handle(r=>content.studyMedia(r.user,r.params.courseId,r.params.lessonId,r.params.mediaId)));
    out.get("/:courseId/builder",handle(r=>content.builder(r.user,r.params.courseId,r.query)));
    out.post("/:courseId/content",handle(r=>content.mutate(r.user,r.params.courseId,r.body)));
    out.post("/:courseId/lessons/:lessonId/video",handle(r=>content.video(r.user,r.params.courseId,r.params.lessonId,r.body),201));
    out.post("/portfolio",handle(r=>content.portfolio(r.user,r.body)));
    out.post("/certificates",handle(r=>content.awards(r.user,r.body)));
    out.post("/:courseId/session",handle(r=>content.session(r.user,r.params.courseId,r.body)));
    out.post("/:courseId/analytics",handle(r=>content.analytics(r.user,r.params.courseId,r.body)));
    out.post("/:courseId/moderation",handle(r=>content.moderation(r.user,r.params.courseId,r.body)));
    out.post("/:courseId/report",handle(r=>content.report(r.user,r.params.courseId,r.body)));
    out.post("/:courseId/marketplace",handle(r=>content.marketplace(r.user,r.params.courseId,r.body)));
    out.get("/:courseId/marketplace/video/:mediaId",handle(r=>content.marketplaceVideo(r.user,r.params.courseId,r.params.mediaId)));
    out.post("/:courseId/discussion",handle(r=>content.discussion(r.user,r.params.courseId,r.body)));
    out.post("/:courseId/notices",handle(r=>content.notices(r.user,r.params.courseId,r.body)));
    out.post("/:courseId/gradebook",handle(r=>content.gradebook(r.user,r.params.courseId,r.body)));
    out.post("/:courseId/completion-policy",handle(r=>content.completionPolicy(r.user,r.params.courseId,r.body)));
    out.post("/:courseId/makeup",handle(r=>content.makeup(r.user,r.params.courseId,r.body)));
    out.post("/:courseId/complete",handle(r=>content.complete(r.user,r.params.courseId,r.body)));
    out.post("/:courseId/progress",handle(r=>content.roster(r.user,r.params.courseId,r.body)));
    out.post("/:courseId/work",handle(r=>content.work(r.user,r.params.courseId,r.body)));
    out.post("/:courseId/work/:activityId/:submissionId/pdf",
      (req,res,next)=>{
        if(req.headers["content-type"]!=="application/pdf")return res.status(400).json({success:false,message:"PDF required."});
        rawPdf(req,res,error=>error?res.status(400).json({success:false,message:"PDF must be at most 3 MiB."}):next());
      },
      handle(r=>content.workPdf(r.user,r.params.courseId,r.params.activityId,r.params.submissionId,r.body),201));
    out.post("/:courseId/lessons/:lessonId/pdf",
      (req,res,next)=>{
        if(req.headers["content-type"]!=="application/pdf")return res.status(400).json({success:false,message:"PDF required."});
        rawPdf(req,res,error=>error?res.status(400).json({success:false,message:"PDF must be at most 3 MiB."}):next());
      },
      handle(r=>content.pdf(r.user,r.params.courseId,r.params.lessonId,r.body,r.headers["x-course-material-title"]),201));
    out.post("/:courseId/lessons/:lessonId/media/:mediaId/remove",handle(r=>content.remove(r.user,r.params.courseId,r.params.lessonId,r.params.mediaId,r.body)));
    out.get("/:courseId/lessons/:lessonId/media/:mediaId/access",handle(r=>content.access(r.user,r.params.courseId,r.params.lessonId,r.params.mediaId)));
  }
  return out;
}
module.exports={createCourseRoutes,createCourseRateLimiter};
