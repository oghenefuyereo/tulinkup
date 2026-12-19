"use strict";
const pool=require("../config/db");
const {publicReviews,runReview}=require("../services/verifiedTutorReviews");
function fail(res,e){
 const status=e.statusCode||({ "42501":403,"22023":400,"22P02":400,"P0404":404,"P0409":409 }[e.code])||503;
 if(status>=500)console.warn("Tutor review service unavailable.");
 return res.status(status).json({success:false,message:({400:"Check review information.",401:"Sign in again.",403:"Review access denied.",404:"Review unavailable.",409:"Session changed. Refresh and try again."})[status]||"Reviews temporarily unavailable."});
}
async function getTutorReviews(req,res){
 res.set("Cache-Control","no-store");
 try{
  const raw=req.query.offset??"0";
  if(typeof raw!=="string"||!/^\d{1,6}$/.test(raw))return res.status(400).json({success:false,message:"Invalid page."});
  return res.json({success:true,...await publicReviews(pool,req.params.tutorId,Number(raw))});
 }catch(e){return fail(res,e);}
}
async function reviewAction(req,res){
 res.set("Cache-Control","private, no-store");
 try{return res.json({success:true,...await runReview(pool,req.user,req.body)});}
 catch(e){return fail(res,e);}
}
module.exports={getTutorReviews,reviewAction};
