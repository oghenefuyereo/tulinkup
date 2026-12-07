"use strict";
const { readTutorIdentityReview } = require("../services/adminTutorIdentityReviewService");
async function getTutorIdentityReview(req, res) {
  res.set("Cache-Control", "private, no-store");
  if (process.env.TUTOR_APPLICATION_SANDBOX_ENABLED !== "true") return res.status(503).json({success:false,message:"Screening unavailable."});
  if (Object.keys(req.query || {}).length) return res.status(400).json({success:false,message:"Unexpected query parameters."});
  try {
    const review = await readTutorIdentityReview(req.user, req.params.tutorUserId);
    return res.json({success:true,review});
  } catch (err) {
    const status = [400,401,403,404,503].includes(err.statusCode) ? err.statusCode : 503;
    return res.status(status).json({success:false,message:"Identity review unavailable."});
  }
}
module.exports = { getTutorIdentityReview };
