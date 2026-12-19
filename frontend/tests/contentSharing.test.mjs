import test from "node:test";
import assert from "node:assert/strict";
import {sharingLinks,sharingRequest} from "../src/lib/contentSharing.mjs";
test("all external channels use the exact same-origin canonical link",()=>{
 const links=sharingLinks("https://tulinkup-staging.vercel.app","/courses/xyz?preview=1#course-preview","Design & art");
 assert.equal(links.href,"https://tulinkup-staging.vercel.app/courses/xyz?preview=1#course-preview");
 for(const name of ["whatsapp","facebook","linkedin","x","telegram","email"])assert.ok(links[name].includes(encodeURIComponent(links.href)),name);
 for(const path of ["https://evil.invalid","//evil.invalid","/\\evil.invalid","javascript:alert(1)"])assert.throws(()=>sharingLinks("https://stage.invalid",path,"test"));
});
test("target reads use same-origin no-store; mutations use strict JSON",async()=>{
 const original=globalThis.fetch,calls=[];
 try{
  globalThis.fetch=async(url,options)=>{calls.push({url,options});return Response.json({success:true});};
  await sharingRequest({action:"target",kind:"post",id:"15"});
  await sharingRequest({action:"repost",kind:"post",id:"15",thoughts:""});
  assert.equal(calls[0].url,"/api/sharing?kind=post&id=15");
  assert.equal(calls[0].options.cache,"no-store");
  assert.equal(calls[1].options.method,"POST");
  assert.equal(JSON.parse(calls[1].options.body).action,"repost");
  globalThis.fetch=async()=>Response.json({success:false,message:"Unavailable"},{status:404});
  await assert.rejects(()=>sharingRequest({action:"target",kind:"post",id:"15"}),{status:404});
 }finally{globalThis.fetch=original;}
});
