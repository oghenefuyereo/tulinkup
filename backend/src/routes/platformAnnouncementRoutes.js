"use strict";
function createPlatformAnnouncementRoutes({service,authenticate,protect,requireSuperAdmin,router=null}){
 const out=router||require("express").Router();
 out.use((req,res,next)=>{res.set("Cache-Control","private, no-store");next();});
 const handle=fn=>async(req,res)=>{
  try{return res.json({success:true,...await fn(req)});}
  catch(e){const status=({"22023":400,"23514":400,"23502":400,"42501":403,P0404:404,P0409:409})[e.code]??503;
   return res.status(status).json({success:false,message:({400:"Check announcement details.",403:"Access denied.",404:"Announcement unavailable.",409:"Announcement changed. Refresh and retry.",503:"Announcements temporarily unavailable."})[status]});}
 };
 out.get("/",(req,res,next)=>req.headers.authorization?authenticate(req,res,next):next(),handle(req=>{
  if(Object.keys(req.query).some(k=>k!=="offset")||! /^(0|[1-9]\d{0,5})$/.test(req.query.offset??"0")||Array.isArray(req.query.offset))throw Object.assign(Error(),{code:"22023"});
  return service.list(req.user,Number(req.query.offset??0));
 }));
 out.post("/admin",protect,requireSuperAdmin,handle(req=>service.admin(req.user,req.body)));
 return out;
}
module.exports={createPlatformAnnouncementRoutes};
