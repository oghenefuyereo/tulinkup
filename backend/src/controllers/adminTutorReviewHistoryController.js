"use strict";
const { readReviewHistory } = require("../services/adminTutorReviewHistoryService");
async function getReviewHistory(req, res) {
  res.set("Cache-Control", "private, no-store");
  if (process.env.TUTOR_APPLICATION_LIVE_ENABLED !== "true") return res.status(503).json({success:false,message:"Application review unavailable."});
  if (req.user?.role !== "admin") return res.status(403).json({success:false,message:"Administrator access required."});
  if (Object.keys(req.query || {}).length) return res.status(400).json({success:false,message:"Invalid request."});
  try {
    const history = await readReviewHistory(req.user, req.params.applicationId);
    return res.json({success:true,history});
  } catch (error) {
    const status = [400,401,403,404,409,503].includes(error.statusCode) ? error.statusCode : 503;
    return res.status(status).json({success:false,message:"Review history unavailable."});
  }
}
module.exports = {getReviewHistory};
