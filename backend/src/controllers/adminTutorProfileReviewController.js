"use strict";
const { readTutorProfile } = require("../services/adminTutorProfileReviewService");
async function getTutorProfileReview(req,res) {
  res.set("Cache-Control","private, no-store");
  if (process.env.TUTOR_APPLICATION_SANDBOX_ENABLED !== "true") return res.status(503).json({success:false});
  if (Object.keys(req.query || {}).length) return res.status(400).json({success:false});
  try {
    const profile = await readTutorProfile(req.user,req.params.tutorUserId);
    return res.json({success:true,profile});
  } catch (error) {
    const status = [400,401,403,404,503].includes(error.statusCode) ? error.statusCode : 503;
    return res.status(status).json({success:false});
  }
}
module.exports = { getTutorProfileReview };
