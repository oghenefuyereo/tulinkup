"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {actor,createCourseDraftService}=require("../src/services/courseDraftService");
test("only server approved educator students can reach authoring RPC",async()=>{
  assert.throws(()=>actor({role:"student",userId:1},true),{status:403});
  assert.throws(()=>actor({role:"student",userId:1,educatorApproved:"true"},true),{status:403});
  assert.throws(()=>actor({role:"admin",userId:1,educatorApproved:true},true),{status:403});
  assert.equal(actor({role:"student",userId:1,educatorApproved:true},true),"1");
  assert.equal(actor({role:"tutor",userId:2},true),"2");
  assert.equal(actor({role:"student",userId:3}),"3");
  const service=createCourseDraftService({database:{query:async()=>{throw Object.assign(new Error("revoked"),{code:"42501"});}}});
  await assert.rejects(()=>service.create({role:"student",userId:1,educatorApproved:true},{courseId:"00000000-0000-4000-8000-000000000001",title:"Fixture",description:"",subject:"Design",format:"self_paced",level:"all"}),{status:403});
});
