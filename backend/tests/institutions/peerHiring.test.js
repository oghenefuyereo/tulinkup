"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {randomUUID,createHash}=require("node:crypto");
const {createPortal}=require("../../src/services/institutionPortal");
const origin="https://campus.invalid",session="7".repeat(64),id=randomUUID(),student={role:"student",userId:"111"};
const file=Buffer.from("%PDF-1.4\n%%EOF").toString("base64");
Object.assign(process.env,{CAMPUS_MEMBERSHIP_ENABLED:"true",PEER_APPLICATION_KEY:"a".repeat(64),MEETINGS_VIDEO_ENABLED:"true",MEETINGS_ENABLED:"true"});
const application={op:"peerApply",campus:"42",id,revision:0,course:"Graphic Design",code:"des 101",grade:85.5,year:2,
 studentId:"S-01234",program:"Design",motivation:"Teach design to others",experience:"",availability:"Tuesday",consent:true,file};
function mock(callback=args=>({args}),scope=origin){
 return createPortal({origin:scope,db:{async query(sql,args){assert.match(sql,/public.peer_hiring/);return {rows:[{value:callback(args)}]};}}});
}
const api=mock(),read={op:"peerRead",id,session,revision:1};
test("Private ID and PDF encrypted per request and readable by authorized reviewer",async()=>{
 const {args}=await api.campus(application,student);
 assert.deepEqual(args.slice(0,4),[origin,"111",null,"peerApply"]);
 const d=args[4];
 assert.equal(d.code,"DES 101");assert.equal(d.studentId,undefined);assert.notEqual(d.file,file);
 assert.notEqual((await api.campus(application,student)).args[4].privateId,d.privateId);
 const server=mock(a=>{assert.equal(a[1],null);assert.equal(a[2],createHash("sha256").update(session).digest("hex"));return d;});
 assert.deepEqual(await server.portal(read),{studentId:"S-01234",file});
 await assert.rejects(server.portal({...read,id:randomUUID()}));
 await assert.rejects(mock(()=>d,origin+"/other").portal(read));
 await assert.rejects(mock(()=>({...d,file:d.privateId})).portal(read));
});
for(const [label,change] of Object.entries({consent:{consent:false},identity:{actor:1},grade:{grade:101},year:{year:0},course:{code:"///"},blank:{studentId:" "},scope:{campus:"-1"},pdf:{file:"YWJj"},size:{file:"x".repeat(700001)},version:{revision:-1}})){
 test("Reject invalid "+label,()=>assert.rejects(api.campus({...application,...change},student),{code:"22023"}));
}
test("Student may not impersonate reviewer",()=>assert.rejects(api.campus(read,student)));
test("Staff session required",()=>assert.rejects(api.portal({...read,session:null}),{code:"42501"}));
test("No tutor account applications",()=>assert.rejects(api.campus(application,{role:"tutor",userId:11}),{code:"42501"}));
test("Mandatory encryption",async()=>{
 const old=process.env.PEER_APPLICATION_KEY;delete process.env.PEER_APPLICATION_KEY;
 try{await assert.rejects(api.campus(application,student),{code:"CONFIG"});}finally{process.env.PEER_APPLICATION_KEY=old;}
});
test("Interview link bound to campus origin and private to applicant",async()=>{
 const token="c".repeat(64),url=origin+"/meetings/invite#token="+token;
 const body={op:"peerInterview",session,id,revision:1,url};
 await assert.rejects(api.portal({...body,url:url.replace("campus","other")}));
 const {args}=await api.portal(body);assert.equal(args[4].url,undefined);assert.equal(args[4].digest,createHash("sha256").update(token).digest("hex"));
 const service=mock(()=>({items:[{id,encrypted_invite:args[4].secret}]})),list={op:"peerList",offset:0,search:""};
 assert.deepEqual((await service.campus({...list,campus:"42"},student)).items,[{id,invitation:url}]);
 assert.deepEqual((await service.portal({...list,session})).items,[{id}]);
});
test("Approval requires compensation and bounded hours",async()=>{
 const b={...read,op:"peerDecision",decision:"approved",compensation:"CAD 20/hour",hours:8,note:""};
 await api.portal(b);await assert.rejects(api.portal({...b,compensation:""}));await assert.rejects(api.portal({...b,hours:41}));
});
test("Require document request instructions",()=>assert.rejects(api.portal({...read,op:"peerDecision",decision:"documents",note:"",hours:null,compensation:""})));
test("No invalid dates",()=>assert.rejects(api.campus({op:"peerSlot",campus:"42",id,revision:1,time:"2027-02-31T10:00:00.000Z"},student)));
test("Booking cannot override tutor or notification settings",async()=>{
 const b={op:"peerBook",campus:"42",slot:id};await api.campus(b,student);
 await assert.rejects(api.campus({...b,notify:true},student));await assert.rejects(api.campus({...b,host_id:5},student));
});
