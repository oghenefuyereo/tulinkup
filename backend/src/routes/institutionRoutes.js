"use strict";
function mountPartnerships(app,service,demos,onboarding,portal){
 const {protect}=require("../middleware/authMiddleware");
 const {requireAdmin,requireSuperAdmin}=require("../middleware/adminMiddleware");
 const handler=name=>async(req,res)=>{
  res.set("Cache-Control","private, no-store");
  try{
   if(!req.is("application/json")||!req.body||Buffer.byteLength(JSON.stringify(req.body))>(name==="onboard"?380000:name==="campus"&&["peerApply","peerFile"].includes(req.body.op)?740000:16000))return res.status(400).json({success:false});
   const result=await (["portal","link","board","campus","directory"].includes(name)?portal:name==="guest"||name==="admin"?demos:name==="setup"||name==="onboard"?onboarding:service)[name](req.body,req.user,req.ip);
   return res.json({success:true,...result});
  }catch(e){
   const status=new Map([["22023",400],["42501",403],["P0404",404],["P0409",409],["P0429",429]]).get(e.code)||503;
   if(status===503)console.error("Institution request unavailable",name);
   return res.status(status).json({success:false});
  }
 };
 app.post("/api/institutions/portal",handler("portal"));
 app.post("/api/institutions/campus",protect,handler("campus"));
 app.post("/api/admin/institution-directory",protect,requireAdmin,requireSuperAdmin,handler("directory"));
 app.post("/api/institutions/board",protect,handler("board"));
 app.post("/api/admin/institution-link",protect,requireAdmin,requireSuperAdmin,handler("link"));
 app.post("/api/admin/institution-setup",protect,requireAdmin,requireSuperAdmin,handler("setup"));
 app.post("/api/institutions/onboard",handler("onboard"));
 app.post("/api/institutions/demo",handler("guest"));
 app.post("/api/admin/demos",protect,requireAdmin,handler("admin"));
 app.post("/api/institutions/apply",handler("apply"));
 app.post("/api/institutions/verify",handler("verify"));
 app.post("/api/admin/partnerships",protect,requireAdmin,requireSuperAdmin,handler("review"));
}
module.exports={mountPartnerships};
