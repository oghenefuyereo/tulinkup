"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {createPartnerships,validate,digest,template}=require("../../src/services/institutionPartnerships");
const origin="https://staging.example.org",id="faa05b87-f85d-4245-8231-ac2fd8233942";
const valid={institution:" College ",type:"College",size:"Under 500",country:"Canada",email:"A@dept.school.edu",
 website:"https://www.school.edu/home",role:"Dean",representative:"Sam Doe",services:["Courses"],consent:true,demo:true,trap:""};
test("Trim, normalize domain and retain only allowlisted fields",()=>{
 const v=validate({...valid,state:"approved",reviewer:7});
 assert.equal(v.email,"a@dept.school.edu");assert.equal(v.details.institution,"College");
 assert.equal(v.details.website,"https://www.school.edu");assert.equal(v.details.state,undefined);assert.equal(v.details.reviewer,undefined);
});
for(const change of [{email:"a@fakeschool.edu"},{email:"a@school.edu.fake.com"},{email:"a@gmail.com",website:"https://gmail.com"},
 {website:"http://school.edu"},{website:"https://localhost"},{website:"https://foo@school.edu"},{email:"a@school.edu\nb@school.edu"},
 {services:[]},{services:["Courses","Courses"]},{services:["Admin"]},{type:"x"},{demo:"true"},{trap:"bot"},{consent:false},
 {country:" "},{role:""},{phone:"<script>"},{message:"x".repeat(1501)}]){
 test("Reject "+JSON.stringify(change).slice(0,60),()=>assert.throws(()=>validate({...valid,...change}),{code:"22023"}));
}
function setup(values,slug="campus-demo",sent=true){
 const calls=[],messages=[];
 const service=createPartnerships({origin,slug,key:()=>"b".repeat(64),db:{async query(sql,args){calls.push([sql,args]);return {rows:[{value:values.shift()}]};}},
  mail:async data=>{messages.push(data);return {sent};}});
 return {service,calls,messages};
}
test("Application stores only token digest and never returns token",async()=>{
 const {service,calls,messages}=setup([{id}]);
 assert.deepEqual(await service.apply(valid),{});
 const token=messages[0].text.split("#token=")[1];
 assert.match(token,/^[0-9a-f]{64}$/);assert.equal(calls[0][1][3],digest(token));
 assert.equal(messages[0].to,"a@dept.school.edu");assert.ok(!JSON.stringify(calls).includes(token));
});
test("Disabled sender cannot report success",async()=>{await assert.rejects(setup([{id}],"demo",false).service.apply(valid));});
test("Verification uses server scope and returns account-free demo access",async()=>{
 const {service,calls}=setup([{demo:true,existing:false,applicationId:id}]);
 const token="d".repeat(64);
 assert.match((await service.verify({token,origin:"evil"})).booking,/^\/institutions\/demo#access=/);
 assert.deepEqual(calls[0][1],[origin,digest(token)]);
});
test("Reject malformed token",async()=>await assert.rejects(setup([]).service.verify({token:"x"}),{code:"22023"}));
test("Cannot redirect demo to external website",async()=>assert.equal((await setup([{demo:true}],"https://example.org").service.verify({token:"d".repeat(64)})).booking,null));
const admin={role:"admin",adminAccess:{tier:"super_admin"},userId:"23",sessionVersion:2,sessionDigest:"f".repeat(64)};
const decision={action:"decide",outcome:"approved",id,note:"Checked authority"};
test("Admin credentials come exclusively from the session",async()=>{
 const {service,calls}=setup([{state:"approved"}]);
 await service.review({...decision,userId:8},admin);
 assert.deepEqual(calls[0][1],[origin,"23",2,admin.sessionDigest,null,null,id,"approved",decision.note]);
});
test("Ordinary admin cannot read queue",async()=>await assert.rejects(setup([]).service.review({action:"list",state:"pending",offset:0},{...admin,adminAccess:{tier:"admin"}}),{code:"42501"}));
for(const change of [{id:"no"},{outcome:"active"},{note:""},{action:"list",state:"unverified",offset:0},{action:"list",state:"pending",offset:-1}]){
 test("Invalid review "+JSON.stringify(change),async()=>await assert.rejects(setup([]).service.review({...decision,...change},admin),{code:"22023"}));
}
for(const kind of ["review","receipt","approved","declined"]){
 test("Worker delivers "+kind+" with stable key and lease",async()=>{
 const {service,calls,messages}=setup([{kind,id,application:id,demo:true,recipient:"a@school.edu",lease:"lease"},{updated:true},{}]);
 await service.tick();
 assert.equal(messages[0].idempotencyKey,"partnership:"+id);
 assert.equal(messages[0].text.includes("/dashboard/admin"),kind==="review");
 assert.equal(messages[0].text.includes("/institutions/demo#access="),["receipt","approved"].includes(kind));
 assert.deepEqual(calls[1][1],[origin,id,"lease",true]);
 });
}
test("Logo attached and links escaped",()=>{const result=template("verify",'https://example.org/"');assert.match(result.html,/&quot;/);assert.match(result.html,/cid:tulinkup-meetings-logo/);});
test("A failed provider response releases the lease for retry",async()=>{
 const {service,calls}=setup([{kind:"receipt",id,demo:false,recipient:"a@school.edu",lease:"lease"},{updated:true},{}],"demo",false);
 await service.tick();
 assert.deepEqual(calls[1][1],[origin,id,"lease",false]);
});
test("Admin list binds active session and bounds the page",async()=>{
 const {service,calls}=setup([{items:[],hasMore:false}]);
 await service.review({action:"list",state:"pending",offset:10},admin);
 assert.deepEqual(calls[0][1],[origin,"23",2,admin.sessionDigest,"pending",10,null,null,null]);
});
test("Applications use random single-use credentials",async()=>{
 const {service,calls}=setup([{id},{id}]);
 await service.apply(valid);await service.apply(valid);assert.notEqual(calls[0][1][3],calls[1][1][3]);
});
