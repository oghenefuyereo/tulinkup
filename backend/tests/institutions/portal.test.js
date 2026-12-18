"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {randomUUID,createHash}=require("node:crypto");
const {createPortal,parse}=require("../../src/services/institutionPortal");
const origin="https://test.invalid",id=randomUUID(),session="1".repeat(64);
const hash=x=>createHash("sha256").update(x).digest("hex");
const request={op:"request",email:"User@Test.edu",domain:"www.Test.edu"};
function fake(recipient=true){
 const messages=[],queries=[];
 const api=createPortal({origin,mail:async m=>{messages.push(m);return {sent:true};},db:{async query(sql,args){
  queries.push(args);return {rows:[{value:args[1]==="request"&&recipient?{to:"user@test.edu"}:{}}]};
 }}});
 return {...api,messages,queries};
}
test("Sign-in uses domain, normalized email, digest and private fragment",async()=>{
 const m=fake();assert.deepEqual(await m.portal(request),{});
 const token=m.messages[0].text.split("#login=")[1];
 assert.match(token,/^[a-f0-9]{64}$/);assert.deepEqual(m.queries[0],[origin,"request",hash(token),{email:"user@test.edu",domain:"test.edu"}]);
});
test("No account disclosure",async()=>{const m=fake(false);assert.deepEqual(await m.portal(request),{});assert.equal(m.messages.length,0);});
test("Email-only exchange cannot issue a session",async()=>{
 const m=fake();await assert.rejects(m.portal({op:"exchange",token:session}),{code:"42501"});assert.equal(m.queries.length,0);
});
test("Domain optional for accepted staff",async()=>{
 const m=fake();await m.portal({...request,domain:""});assert.equal(m.queries[0][3].domain,"");
});
test("No client identity passed to dashboard",async()=>{
 const m=fake();await m.portal({op:"students",offset:0,session});assert.deepEqual(m.queries[0],[origin,"students",hash(session),{offset:0}]);
});
test("Staff invite reuses onboarding",async()=>{
 const m=fake();assert.equal((await m.portal({op:"invite",session,email:request.email})).sent,true);
 const token=m.messages[0].text.split("#token=")[1];assert.equal(m.queries[0][3].digest,hash(token));
});
test("Campus connection requires super admin",async()=>{
 const m=fake();await assert.rejects(m.link({op:"link",campus:"1",application:id},{role:"admin"}),{code:"42501"});assert.equal(m.queries.length,0);
});
test("Campus identity comes from student session",async()=>{
 const m=fake();await m.board({},{role:"student",userId:"2"});assert.deepEqual(m.queries[0],[origin,"2"]);
 await assert.rejects(m.board({},{role:"tutor",userId:"1"}));await assert.rejects(m.board({userId:"3"},{role:"student",userId:"2"}));
});
for(const [i,b] of [
 {op:"overview",session,application:id},{op:"overview",session,staffId:id},{op:"overview",session,campus:"1"},{op:"overview",session:"bad"},
 {op:"exchange",token:"bad"},{...request,email:"bad\n@test.edu"},{...request,domain:"https://test.edu"},
 {op:"students",offset:-1,session},{op:"sessions",offset:1.5,session},{op:"tutors",offset:999999,session},
 {op:"publish",title:" ",body:"ok",starts:null,session},{op:"publish",title:"ok",body:"ok",starts:"tomorrow",session},
 {op:"pause",student:"0",paused:true,session},{op:"pause",student:"2",paused:"false",session},
 {op:"remove",id:"bad",session},{op:"review",decision:"pending",id,session},{op:"profile",summary:"valid description",version:1,color:"red",session},
 {op:"__proto__",session},{op:"revoke",id,session,userId:3}
].entries())test("Malformed or untrusted portal input "+i,async()=>{const m=fake();await assert.rejects(m.portal(b));assert.equal(m.queries.length,0);});
test("Plain announcements and dated events",()=>{
 for(const starts of [null,"2027-02-01T18:00:00.000Z"])assert.equal(parse({op:"publish",title:"Campus",body:"Welcome",starts,session}).starts,starts);
});
