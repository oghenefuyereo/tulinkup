"use strict";
const { readTutorBackgroundReview } = require("../services/adminTutorBackgroundReviewService");
async function getTutorBackgroundReview(req, res) {
  res.set("Cache-Control", "private, no-store");
  if (process.env.TUTOR_APPLICATION_SANDBOX_ENABLED !== "true") return res.status(503).json({success:false,message:"Screening unavailable."});
  if (Object.keys(req.query || {}).length) return res.status(400).json({success:false,message:"Invalid request."});
  try {
    const review = await readTutorBackgroundReview(req.user, req.params.tutorUserId);
    return res.json({success:true,review});
  } catch (error) {
    const status = [400,401,403,404,503].includes(error.statusCode) ? error.statusCode : 503;
    return res.status(status).json({success:false,message:"Background review unavailable."});
  }
}
module.exports = { getTutorBackgroundReview };
