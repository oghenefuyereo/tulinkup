"use strict";
const test=require("node:test"),assert=require("node:assert/strict"),{randomUUID}=require("node:crypto"),sharp=require("sharp");
const {createCourseContentService}=require("../../src/services/courseContentService");
const {thumbnail}=require("../../src/services/coursePhase13");
const scope="https://example.test",course=randomUUID(),lesson=randomUUID(),media=randomUUID(),student={role:"student",userId:7},tutor={role:"tutor",userId:4};
function setup(){const calls=[],signed=[];return {calls,signed,service:createCourseContentService({scope,muxFactory:()=>({createPlaybackAccess:id=>{signed.push(id);return {playbackUrl:"https://stream.mux.com/fixture.m3u8"};}}),database:{query:async q=>{calls.push(q);return {rowCount:1,rows:[{result:q.values[3]==="video"?{playbackId:"fixture"}:{saved:true}}]};}}})};}
test("marketplace actions preserve authenticated scope and validate inputs",async()=>{
 const {service:s,calls}=setup();
 await s.marketplace(student,course,{action:"review",rating:4,body:" Good "});
 assert.deepEqual(calls[0].values,["7",course,scope,"review",JSON.stringify({rating:4,body:"Good"})]);
 await s.marketplace(tutor,course,{action:"preview_set",lessonId:lesson,mediaId:media});
 assert.deepEqual(calls[1].values,["4",course,scope,"preview_set",JSON.stringify({lessonId:lesson,mediaId:media})]);
 for(const body of [{action:"review",rating:6,body:"x"},{action:"wishlist",saved:"true"},{action:"reviews",offset:-1},{action:"review",rating:3,body:"x",scope:"other"},{action:"video",mediaId:media}])await assert.rejects(s.marketplace(student,course,body),{status:400});
 await assert.rejects(s.marketplace(student,course,{action:"promo_set",mediaId:media}),{status:403});
});
test("preview route signs only database-authorized provider IDs",async()=>{
 const {service:s,calls,signed}=setup();
 const result=await s.marketplaceVideo(student,course,media);
 assert.deepEqual(calls[0].values,["7",course,scope,"video",JSON.stringify({mediaId:media})]);
 assert.deepEqual(signed,["fixture"]);assert.equal(result.kind,"video");
});
test("thumbnail is re-encoded to bounded WebP and invalid data is rejected",async()=>{
 const png=await sharp({create:{width:32,height:32,channels:3,background:"#334455"}}).png().toBuffer();
 const encoded=await thumbnail(png.toString("base64"));
 assert.ok(encoded.length<=48000);
 const metadata=await sharp(Buffer.from(encoded,"base64")).metadata();
 assert.equal(metadata.format,"webp");assert.equal(metadata.width,480);assert.equal(metadata.height,270);
 await assert.rejects(thumbnail(Buffer.from("<svg/>").toString("base64")),{status:400});
 await assert.rejects(thumbnail("a".repeat(48001)),{status:400});
});
test("wishlist uses existing scoped catalog",async()=>{
 const {service:s,calls}=setup();await s.catalog(student,{view:"wishlist"});
 assert.deepEqual(calls[0].values,["7",scope,"wishlist","","",0]);
});
