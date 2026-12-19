"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {randomUUID,createHash}=require("node:crypto");
const {createRecruitment,validate}=require("../../src/services/recruitment");
const {createPortal}=require("../../src/services/institutionPortal");
const {validate:partnership}=require("../../src/services/institutionPartnerships");
const origin="https://site.example",session="a".repeat(64),id=randomUUID(),job=randomUUID(),student={userId:"11",role:"student"};
process.env.PEER_APPLICATION_KEY="1".repeat(64);
const hash=v=>createHash("sha256").update(v).digest("hex");
function create(value=a=>({a}),mail=async()=>({sent:true})){
 return createRecruitment({origin,mail,db:{query:async(sql,args)=>{assert.match(sql,/public.hiring_api/);return {rows:[{value:value(args)}]};}}});
}
const api=create(),apply={op:"apply",job,id,letter:"I am interested in this opportunity.",consent:true,file:null};
const posting={op:"publish",session,id:job,title:"Design tutor",type:"Part-time",location:"Ontario",arrangement:"Hybrid",pay:"CAD 20 per hour",description:"An introduction to design for our community",deadline:"2027-01-01T00:00:00.000Z"};
test("Institution recruitment service interest",()=>{
 const v=partnership({demo:false,consent:true,trap:"",services:["Jobs and recruitment"],type:"School",size:"Under 500",email:"a@school.edu",website:"https://school.edu",institution:"School",country:"Canada",representative:"Test",role:"Dean"});
 assert.deepEqual(v.details.services,["Jobs and recruitment"]);
});
test("Sign-in uses random email fragment and digest only",async()=>{
 let args,out;
 const svc=create(a=>{args=a;return {to:a[6].email};},async info=>{out=info;return {sent:true};});
 assert.deepEqual(await svc.call("employer",{op:"request",email:"Me@company.org"},null,"127.0.0.1"),{});
 const key=out.text.split("#login=")[1];assert.equal(hash(key),args[4]);assert.equal(args[6].email,"me@company.org");assert.ok(!JSON.stringify(args).includes(key));
});
test("Exchange rotates login into separately hashed session",async()=>{
 let args;const svc=create(a=>{args=a;return {};});
 const value=await svc.call("employer",{op:"exchange",token:session});
 assert.equal(args[4],hash(session));assert.equal(args[6].next,hash(value.session));assert.notEqual(value.session,session);
});
test("Session bound to signed in company",async()=>{
 const {a}=await api.call("employer",posting);assert.deepEqual(a.slice(0,6),[origin,"employer",null,null,hash(session),"publish"]);assert.equal(a[6].info.title,posting.title);
});
test("Institution portal uses its own cookie",async()=>{
 const portal=createPortal({origin,db:{query:async(_,a)=>({rows:[{value:a}]})}});
 const a=await portal.portal({op:"recruitment",session,payload:{...posting,session:"f".repeat(64)}});
 assert.equal(a[4],hash(session));assert.equal(a[1],"school");
});
test("Protected administrator credentials injected by server",async()=>{
 const {a}=await api.call("admin",{op:"employers",page:0},{sessionDigest:session,userId:"5",sessionVersion:2});
 assert.deepEqual(a.slice(1,5),["admin","5",2,session]);
});
test("Employer website domain normalization",()=>{
 const d=validate("employer",{op:"register",session,revision:1,consent:true,name:"Design",website:"https://www.design.org/home",representative:"Owner",role:"CEO",about:"We design educational materials."},origin);
 assert.equal(d.domain,"design.org");assert.equal(d.profile.website,"https://www.design.org");
});
for(const [name,mode,b] of [
 ["free address","employer",{op:"request",email:"a@gmail.com"}],
 ["invalid domain","employer",{op:"request",email:"a@localhost"}],
 ["missing session","employer",{op:"account"}],
 ["forged actor","student",{...apply,student:2}],
 ["spoofed recruiter","employer",{...posting,company:id}],
 ["unapproved operation","student",posting],
 ["employer cannot approve","employer",{op:"employers",page:0,session}],
 ["no consent","student",{...apply,consent:false}],
 ["invalid attachment","student",{...apply,file:"YWJj"}],
 ["oversize attachment","student",{...apply,file:"a".repeat(700001)}],
 ["expired shape","employer",{...posting,deadline:"Jan 07"}],
 ["invalid job","employer",{...posting,type:"Other"}],
 ["school event restriction","employer",{...posting,type:"Campus event"}],
 ["invalid page","student",{op:"mine",filter:"all",page:-1}],
 ["dangerous link","student",{op:"saveProfile",headline:"Developer",skills:"HTML",experience:"",portfolio:"javascript:alert(1)",certificate:""}],
 ["employer self-invite","employer",{op:"partner",session,id,state:"invite"}],
 ["school self-accept","school",{op:"partner",session,id,state:"accept"}],
 ["forged interview","school",{op:"decision",session,id,job,state:"interview",note:"",url:"https://other.org",revision:1}]
])test("Reject "+name,()=>assert.rejects(api.call(mode,b,student)));
test("Tutor can apply with own identity, admin cannot use candidate access",async()=>{const {a}=await api.call("student",apply,{...student,role:"tutor"});assert.equal(a[2],student.userId);await assert.rejects(api.call("student",apply,{...student,role:"admin"}));});
test("Resume encryption authenticates application",async()=>{
 const file=Buffer.from("%PDF-1.4\n%%EOF").toString("base64");
 const {a}=await api.call("student",{...apply,file},student);
 assert.notEqual(a[6].resume,file);assert.equal(a[6].file,undefined);
 const svc=create(()=>({resume:a[6].resume})),body={op:"resume",session,job,id,revision:1};
 assert.equal((await svc.call("school",body)).file,file);
 await assert.rejects(svc.call("school",{...body,id:randomUUID()}));
});
test("Meeting invite encrypted until retrieved",async()=>{
 const url=origin+"/meetings/invite#token="+session;
 const {a}=await api.call("employer",{op:"decision",session,id,job,state:"interview",note:"",url,revision:1});
 assert.equal(a[6].url,undefined);assert.equal(a[6].digest,hash(session));
 const svc=create(()=>({items:[{id,invite:a[6].secret}]}));
 assert.equal((await svc.call("student",{op:"mine",page:0,filter:"interviews"},student)).items[0].invite,url);
});
test("Email worker leases, retries, and avoids private content",async()=>{
 let claimed=false,result,mail;
 const svc=create(a=>{if(a[5]==="finish"){result=a[6];return {};}if(claimed)return {};claimed=true;return {id,lease:job,to:"test@example.org",kind:"interview"};},async m=>{mail=m;return {sent:false};});
 await svc.tick();assert.deepEqual(result,{id,lease:job,sent:false});assert.match(mail.text,/jobs\?applications/);assert.ok(!mail.text.includes(id));
});
