"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {randomUUID}=require("node:crypto");
const {validate}=require("../../src/services/recruitment");
const id=randomUUID(),session="a".repeat(64),project={kind:"project",version:randomUUID()},certificate={kind:"certificate",version:randomUUID()};
const apply={op:"apply",id,job:randomUUID(),file:null,letter:"I am interested in this position.",consent:true};
const send=(samples,sampleConsent=true)=>validate("student",{...apply,samples,sampleConsent},"https://example.org");
test("Legacy application remains valid",()=>assert.equal(validate("student",apply).id,id));
test("Explicit consent and valid selections",()=>{
 assert.deepEqual(send([project,certificate]).samples,[project,certificate]);
 assert.throws(()=>send([project],false));
});
test("Reject duplicates, excess items and injected data",()=>{
 for(const x of [[],null,[project,project],[project,certificate,project,certificate],[{...project,title:"Forged"}],[{...project,kind:"file"}],[{...project,version:"bad"}]])assert.throws(()=>send(x));
});
for(const mode of ["school","employer"])test(mode+" analytics and work require session",()=>{
 for(const b of [{op:"analytics",page:0},{op:"work",id}]){
  assert.throws(()=>validate(mode,b));
  assert.throws(()=>validate("student",b));
  assert.throws(()=>validate(mode,{...b,session,company:id}));
  assert.ok(validate(mode,{...b,session}));
 }
});
test("Student controls sample selection and removal",()=>{
 assert.equal(validate("student",{op:"removeSamples",id}).id,id);
 assert.equal(validate("student",{op:"samples",page:1}).page,1);
 assert.throws(()=>validate("employer",{op:"removeSamples",id,session}));
});
