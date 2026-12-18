"use strict";
const {actor,object,text,uuid,invalid}=require("./courseDraftService");
const sharp=require("sharp");
const nullableId=v=>v===null?null:uuid(v);
async function thumbnail(value){
 if(value===null)return null;
 if(typeof value!=="string"||value.length>48000||! /^[A-Za-z0-9+/]+={0,2}$/.test(value))invalid();
 try{
  const buffer=Buffer.from(value,"base64");
  const image=sharp(buffer,{limitInputPixels:2000000,failOn:"error"});
  const meta=await image.metadata();
  if(!["jpeg","png","webp"].includes(meta.format)||meta.pages>1)invalid();
  for(const quality of [72,55,40]){
   const result=await image.clone().rotate().resize(480,270,{fit:"cover"}).flatten({background:"#ffffff"}).webp({quality}).toBuffer();
   if(result.length<=36000)return result.toString("base64");
  }
  invalid();
 }catch{invalid();}
}
function phase13Methods(run,scope,signVideo){
 return {
  async marketplace(u,c,b){
   const action=b?.action,ids=[actor(u,["settings","thumbnail","preview_set","promo_set"].includes(action)),uuid(c),scope,action];
   let payload={};
   if(["settings","preview","review_remove","related"].includes(action))object(b,["action"]);
   else if(action==="thumbnail"){object(b,["action","thumbnail"]);payload.thumbnail=await thumbnail(b.thumbnail);}
   else if(action==="preview_set"){object(b,["action","lessonId","mediaId"]);payload={lessonId:nullableId(b.lessonId),mediaId:nullableId(b.mediaId)};if(!payload.lessonId&&payload.mediaId)invalid();}
   else if(action==="promo_set"){object(b,["action","mediaId"]);payload.mediaId=nullableId(b.mediaId);}
   else if(action==="wishlist"){object(b,["action","saved"]);if(typeof b.saved!=="boolean")invalid();payload.saved=b.saved;}
   else if(action==="review"){object(b,["action","rating","body"]);if(!Number.isInteger(b.rating)||b.rating<1||b.rating>5)invalid();payload={rating:b.rating,body:text(b.body,0,2000)};}
   else if(action==="reviews"){object(b,["action","offset"]);if(!Number.isInteger(b.offset)||b.offset<0||b.offset>100000)invalid();payload.offset=b.offset;}
   else invalid();
   return run("marketplace",[...ids,JSON.stringify(payload)]);
  },
  async marketplaceVideo(u,c,m){
   const access=await run("marketplace",[actor(u),uuid(c),scope,"video",JSON.stringify({mediaId:uuid(m)})]);
   return signVideo(access);
  }
 };
}
module.exports={phase13Methods,thumbnail};
