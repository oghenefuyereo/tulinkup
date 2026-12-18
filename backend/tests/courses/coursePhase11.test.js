"use strict";
const test=require("node:test"),assert=require("node:assert/strict"),{randomUUID}=require("node:crypto");
const {createCourseContentService}=require("../../src/services/courseContentService");
const {normalizeVtt}=require("../../src/services/coursePhase11");
const scope="https://example.test",course=randomUUID(),lesson=randomUUID(),media=randomUUID(),student={role:"student",userId:7},tutor={role:"tutor",userId:4};
const fixture="WEBVTT\n\n00:00.000 --> 00:03.000\nHello\n";
function setup(){const calls=[];return {calls,service:createCourseContentService({scope,database:{query:async q=>{calls.push(q);return {rowCount:1,rows:[{result:{saved:true}}]};}}})};}
test("video checkpoints are scoped and bounded",async()=>{
 const {service:s,calls}=setup(),b={action:"save",position:15.125,ranges:[[0,15]],finish:false};
 await s.videoLearning(student,course,lesson,media,b);
 assert.deepEqual(calls[0].values,["7",course,lesson,media,scope,"save",JSON.stringify({position:15.125,ranges:[[0,15]],finish:false})]);
 for(const patch of [{position:Infinity},{position:-1},{ranges:[[1,0]]},{ranges:[[0,7201]]},{finish:"true"},{scope:"other"}])assert.throws(()=>s.videoLearning(student,course,lesson,media,{...b,...patch}));
});
test("caption actions require tutor and validated format",async()=>{
 const {service:s,calls}=setup(),b={action:"caption_set",language:"EN-ca",kind:"captions",label:"English",vtt:fixture};
 assert.throws(()=>s.videoLearning(student,course,lesson,media,b),{status:403});
 await s.videoLearning(tutor,course,lesson,media,b);
 assert.equal(JSON.parse(calls[0].values[6]).language,"en-ca");
 assert.throws(()=>s.videoLearning(tutor,course,lesson,media,{...b,language:"invalid language"}),{status:400});
 assert.throws(()=>s.videoLearning(student,course,lesson,media,{action:"caption_list"}),{status:403});
 await s.videoLearning(student,course,lesson,media,{action:"study"});
 assert.deepEqual(calls[1].values,["7",course,lesson,media,scope,"study","{}"]);
});
test("plain WebVTT validation normalizes encoding and rejects malformed/style/markup",()=>{
 assert.equal(normalizeVtt("\uFEFF"+fixture.replaceAll("\n","\r\n")),fixture);
 for(const v of ["WEBVTT\n\n",fixture.replace("00:03.000","00:00.000"),fixture.replace("Hello","<script>bad</script>"),"WEBVTT\n\nSTYLE\n::cue{color:red}\n",fixture+"x".repeat(32000),fixture.replace("00:03.000","03:01:00.000")])assert.throws(()=>normalizeVtt(v),{status:400});
});
