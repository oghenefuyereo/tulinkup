"use strict";
const {randomBytes,scrypt,timingSafeEqual}=require("node:crypto");
const derive=require("node:util").promisify(scrypt);
let active=0;
async function encode(password,salt=randomBytes(16)){
 if(active>=2)throw Object.assign(new Error("Try again later"),{code:"P0429"});
 active++;
 try{
  const key=await derive(password,salt,64,{N:32768,r:8,p:3,maxmem:64*1024*1024});
  return "s1:"+salt.toString("hex")+":"+key.toString("hex");
 }finally{active--;}
}
async function matches(password,digest){
 const valid=typeof digest==="string"&&/^s1:[a-f0-9]{32}:[a-f0-9]{128}$/.test(digest);
 const computed=await encode(password,valid?Buffer.from(digest.split(":")[1],"hex"):randomBytes(16));
 return valid&&timingSafeEqual(Buffer.from(computed),Buffer.from(digest));
}
module.exports={encode,matches};
