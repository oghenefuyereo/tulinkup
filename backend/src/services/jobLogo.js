"use strict";
function invalid(){throw Object.assign(new Error("Invalid logo"),{code:"22023"});}
async function normalizeLogo(encoded){
 if(typeof encoded!=="string"||encoded.length>699052||!encoded.length||/[^A-Za-z0-9+/=]/.test(encoded))invalid();
 const bytes=Buffer.from(encoded,"base64");
 if(bytes.length>524288||bytes.toString("base64")!==encoded)invalid();
 const png=bytes.subarray(0,8).equals(Buffer.from("89504e470d0a1a0a","hex"));
 const webp=bytes.toString("latin1",0,4)==="RIFF"&&bytes.toString("latin1",8,12)==="WEBP";
 if(!png&&!webp&&bytes.toString("hex",0,3)!=="ffd8ff")invalid();
 const sharp=require("sharp");
 try{
  const image=sharp(bytes,{limitInputPixels:4194304,failOn:"warning"});
  const meta=await image.metadata();
  if(!["jpeg","png","webp"].includes(meta.format)||(meta.pages||1)!==1)invalid();
  const result=await image.rotate().resize(320,320,{fit:"inside",withoutEnlargement:true}).webp({quality:84}).toBuffer();
  if(result.length>135000)invalid();
  return result.toString("base64");
 }catch{invalid();}
}
module.exports={normalizeLogo};
