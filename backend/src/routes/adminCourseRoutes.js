"use strict";
const {mapCourseError}=require("../services/courseDraftService");
function createAdminCourseRoutes({service,protect,requireSuperAdmin,router=null,enabled=()=>process.env.COURSES_ENABLED==="true"}){
 const out=router||require("express").Router();
 out.use(protect,requireSuperAdmin);
 out.post("/",async(req,res)=>{
  res.set("Cache-Control","private, no-store");
  if(!enabled())return res.status(404).json({success:false,message:"Courses unavailable."});
  try{return res.json({success:true,...await service(req.user,req.body)});}
  catch(e){const fault=mapCourseError(e);if(fault.status>=500)console.error("Course moderation unavailable.");return res.status(fault.status).json({success:false,message:fault.message});}
 });
 return out;
}
module.exports={createAdminCourseRoutes};
