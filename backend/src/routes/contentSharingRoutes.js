"use strict";
function createContentSharingRoutes({service,authenticate,protect,requireSuperAdmin}){
 const out=require("express").Router();
 out.use((req,res,next)=>{res.set("Cache-Control","private, no-store");next();});
 const run=(fn,admin=false)=>async(req,res)=>{
  try{res.json({success:true,...await service[admin?"admin":"execute"](req.user,fn(req))});}
  catch(e){const status=({"22023":400,"22P02":400,"42501":403,P0404:404,P0429:429})[e.code]??503;
   res.status(status).json({success:false,message:({400:"Invalid sharing request.",403:"Sharing not permitted.",404:"Content unavailable.",429:"Too many requests. Try again shortly.",503:"Sharing temporarily unavailable."})[status]});}
 };
 out.get("/target/:kind/:id",(req,res,next)=>req.headers.authorization?authenticate(req,res,next):next(),run(req=>({action:"target",kind:req.params.kind,id:req.params.id})));
 out.post("/",protect,run(req=>req.body));
 out.post("/admin",protect,requireSuperAdmin,run(req=>req.body,true));
 return out;
}
module.exports={createContentSharingRoutes};
