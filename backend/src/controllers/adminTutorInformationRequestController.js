"use strict";
const { requestInformation } = require("../services/adminTutorInformationRequestService");
async function postInformationRequest(req, res) {
  res.set("Cache-Control", "private, no-store");
  if (process.env.TUTOR_APPLICATION_LIVE_ENABLED !== "true" || process.env.TUTOR_APPLICATION_INFORMATION_REQUEST_ENABLED !== "true") return res.status(503).json({success:false,message:"Application review unavailable."});
  if (req.user?.role !== "admin") return res.status(403).json({success:false,message:"Administrator access required."});
  if (Object.keys(req.query || {}).length || !req.is("application/json")) return res.status(400).json({success:false,message:"Invalid request."});
  try {
    const result = await requestInformation(req.user, req.params.applicationId, req.body);
    if (result?.requested !== true) return res.status(503).json({success:false,message:"Information request outcome requires confirmation."});
    return res.status(201).json({success:true,requested:true});
  } catch (error) {
    const status = [400,401,403,404,409,503].includes(error.statusCode) ? error.statusCode : 503;
    return res.status(status).json({success:false,message:status === 503 ? "Information request outcome may be uncertain. Do not retry until application status and review history are checked." : "Information request could not be completed."});
  }
}
module.exports = {postInformationRequest};
