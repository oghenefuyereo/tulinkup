"use strict";
const express = require("express");
const { protect } = require("../middleware/authMiddleware");
const service = require("../services/tutorApplicationService");
const router = express.Router();
router.use((req,res,next)=>{res.set("Cache-Control","private, no-store");next();});
router.use(protect);
router.use((req,res,next)=>{
  if(!["tutor","student"].includes(req.user?.role) || !req.user.userId || (req.user.role==="student" && req.user.verificationRequired)) return res.status(403).json({success:false,message:"Tutor access required."});
  if(Object.keys(req.query).length) return res.status(400).json({success:false,message:"Unexpected query parameters."});
  // Keep the new workflow disabled until isolated integration validation.
  if(process.env.TUTOR_APPLICATION_LIVE_ENABLED !== "true") return res.status(503).json({success:false,message:"Tutor application unavailable."});
  next();
});
function handler(operation,write=false,overview=false){
  return async(req,res)=>{
    if(write && !req.is("application/json")) return res.status(415).json({success:false,message:"JSON required."});
    try {
      const application=write ? await operation(req.user.userId,req.body) : await operation(req.user.userId);
      if(overview) {
        return res.json({
          success:true,
          environment:"live",
          application:application.application,
          profileApproval:application.profileApproval
        });
      }
      return res.json({success:true,environment:"live",application});
    } catch(error){
      const messages={400:"Invalid application answers.",403:"Tutor access required.",409:"Application changed. Refresh before continuing.",503:"Application unavailable. Refresh before retrying."};
      const status=Object.hasOwn(messages,error?.statusCode)?Number(error.statusCode):503;
      return res.status(status).json({success:false,message:messages[status]});
    }
  };
}
router.get("/me",handler(service.getMyApplicationOverview,false,true));
router.put("/draft",handler(service.saveApplicationDraft,true));
router.post("/submit",handler(service.submitApplication,true));
const { getMyApplicationFeedback } = require("../services/tutorApplicationFeedbackService");
router.get("/me/feedback", async (req, res) => {
  try {
    const feedback = await getMyApplicationFeedback(req.user.userId);
    return res.json({ success: true, environment: "live", feedback });
  } catch (error) {
    const status = error?.statusCode === 403 ? 403 : 503;
    return res.status(status).json({ success: false, message:
      status === 403 ? "Tutor access required." : "Application feedback unavailable." });
  }
});
module.exports=router;
