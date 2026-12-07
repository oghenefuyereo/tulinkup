"use strict";
const { readSubmittedApplication, readLatestTutorApplication } = require("../services/adminTutorApplicationService");
async function getSubmittedApplication(req,res) {
  res.set("Cache-Control", "private, no-store");
  if (process.env.TUTOR_APPLICATION_SANDBOX_ENABLED !== "true") return res.status(503).json({success:false,message:"Application review unavailable."});
  if (Object.keys(req.query || {}).length) return res.status(400).json({success:false,message:"Unexpected query parameters."});
  try {
    const application = await (req.params.tutorUserId !== undefined ? readLatestTutorApplication(req.user, req.params.tutorUserId) : readSubmittedApplication(req.user, req.params.applicationId));
    return res.json({success:true,application});
  } catch (err) {
    const status = [400,403,404,503].includes(err.statusCode) ? err.statusCode : 503;
    return res.status(status).json({success:false,message:({400:"Invalid request.",403:"Administrator permission required.",404:"Application not found.",503:"Application review unavailable."})[status]});
  }
}
module.exports = { getSubmittedApplication };
