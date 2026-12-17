"use strict";
function verification(content,enabled=()=>process.env.COURSES_ENABLED==="true"){
  let windowStart=0,requests=0;
  return async(req,res)=>{
    res.set("Cache-Control","private, no-store");
    res.set("X-Robots-Tag","noindex, nofollow");
    const now=Date.now();
    if(now-windowStart>=60000){windowStart=now;requests=0;}
    if(++requests>600)return res.status(429).json({success:false});
    if(!enabled()||Object.keys(req.query).length)return res.status(404).json({success:false});
    try{return res.json({success:true,certificate:await content.verify(req.params.id)});}
    catch(err){return res.status([400,404].includes(err.status)?404:503).json({success:false});}
  };
}
module.exports={verification};
