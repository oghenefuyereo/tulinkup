"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {createHash}=require("node:crypto");
const {encryptInvitation,decryptInvitation,formatNotice,createMeetingNotificationService}=require("../../src/services/meetingNotificationService");
const {createMeetingInvitationService}=require("../../src/services/meetingInvitationService");
const {createMeetingEmailStopHandler}=require("../../src/routes/meetingEmailStopRoute");
const origin="https://fixture.example.invalid";
const key="12".repeat(32);
const meetingId="12345678-1234-4234-8234-123456789abc";
const invitationId="12345678-1234-4234-8234-123456789abd";
const jobId="12345678-1234-4234-8234-123456789abe";
const leaseId="12345678-1234-4234-8234-123456789abf";
const token="ab".repeat(32),email="person@example.invalid";
const initial={origin,meetingId,invitationId,email,token,key};
const authorization={deliver:true,email,meetingId,startsAt:"2027-01-01T10:00:00Z",endsAt:"2027-01-01T10:30:00Z",eventType:"email_invitation"};
const digest=t=>createHash("sha256").update(t).digest("hex");
test("encrypted invitation payload is random, authenticated, and bound to meeting/environment",()=>{
  const encryptedPayload=encryptInvitation(initial);
  assert.notEqual(encryptedPayload,encryptInvitation(initial));
  assert.ok(!encryptedPayload.includes(email));assert.ok(!encryptedPayload.includes(token));
  assert.deepEqual(decryptInvitation({...initial,encryptedPayload}),{email,token});
  assert.throws(()=>decryptInvitation({...initial,encryptedPayload,origin:"https://other.example.invalid"}));
  assert.throws(()=>decryptInvitation({...initial,encryptedPayload,invitationId:jobId}));
  assert.throws(()=>decryptInvitation({...initial,encryptedPayload,key:"13".repeat(32)}));
  const bytes=Buffer.from(encryptedPayload,"base64url");bytes[bytes.length-1]^=1;
  assert.throws(()=>decryptInvitation({...initial,encryptedPayload:bytes.toString("base64url")}));
});
test("email invite contains schedule and stop link, without token in URL query",()=>{
  const message=formatNotice({origin,authorization,invitation:{email,token},jobId});
  assert.equal(message.to,email);assert.match(message.text,/Starts:/);assert.match(message.text,/10:00\s*a\.m\. UTC/);
  assert.match(message.html,/Join meeting<\/a>/);assert.ok(message.html.includes("#254494"));
  assert.ok(message.text.includes("Join meeting: "+origin+"/meetings/invite#token="+token+"&email=1"));
  assert.match(message.html,/invalidates your invitation link/);
  assert.ok(message.text.includes(origin+"/meetings/invite#token="+token+"&email=1&stop=1"));
  assert.ok(message.html.includes("&amp;email=1&amp;stop=1"));assert.equal(message.idempotencyKey,"meeting-notice:"+jobId);
});
test("registered reminders use account-protected meeting detail URL and no token",()=>{
  const message=formatNotice({origin,authorization:{...authorization,eventType:"meeting_reminder_15"},invitation:null,jobId});
  assert.ok(message.text.includes(origin+"/meetings/"+meetingId));
  assert.ok(!message.text.includes("#token"));assert.ok(!message.text.includes("stop=1"));
  assert.match(message.html,/Your meeting is starting soon/);
  assert.ok(!message.html.includes("stop reminders for this invitation"));
});
function fixture({allowed=true,fail=false,ready=true,enabled=true,external=true,encryptedPayload,dbError=false}={}){
  const calls=[],emails=[];
  let claimed=false;
  const job={jobId,leaseId,meetingId,invitationId:external?invitationId:null,
    encryptedPayload:external?(encryptedPayload??encryptInvitation(initial)):null,eventType:external?"email_invitation":"meeting_reminder_15"};
  const service=createMeetingNotificationService({
    frontendUrl:origin,key:()=>key,enabled:()=>enabled,emailReady:()=>ready,
    transact:async work=>work({query:async(sql,args)=>{
      calls.push({sql,args});
      let result;
      if(sql.includes("meeting_discover_notices"))result={queued:1};
      else if(sql.includes("meeting_claim_notice")){result={job:claimed?null:job};claimed=true;}
      else if(sql.includes("meeting_authorize_notice")){if(dbError)throw Error("temporary");result={...authorization,deliver:allowed,eventType:job.eventType};}
      else if(sql.includes("meeting_finish_notice"))result={updated:true};
      else if(sql.includes("meeting_stop_email_invitation"))result={processed:true};
      else assert.fail("Unexpected statement");
      return {rowCount:1,rows:[{result}]};
    }}),
    deliverEmail:async data=>{emails.push(data);if(fail)throw Error("Provider failure");return {sent:true};},
  });
  return {service,calls,emails};
}
test("worker discovers, authenticates ciphertext, rechecks access, and confirms delivery",async()=>{
  const {service,calls,emails}=fixture();await service.cycle();
  assert.equal(emails.length,1);
  const auth=calls.find(c=>c.sql.includes("meeting_authorize_notice"));
  assert.deepEqual(auth.args,[jobId,leaseId,email,digest(token)]);
  assert.deepEqual(calls.find(c=>c.sql.includes("meeting_finish_notice")).args,[jobId,leaseId,"sent"]);
  assert.ok(!JSON.stringify(calls).includes(token));
});
test("worker skips cancelled/blocked/expired jobs and sends nothing",async()=>{
  const {service,calls,emails}=fixture({allowed:false});await service.cycle();
  assert.equal(emails.length,0);
  assert.equal(calls.find(c=>c.sql.includes("meeting_finish_notice")).args[2],"skipped");
});
test("provider failure and authorization database failure both schedule retry",async()=>{
  for(const options of [{fail:true},{dbError:true}]){
    const {service,calls}=fixture(options);await service.cycle();
    assert.equal(calls.find(c=>c.sql.includes("meeting_finish_notice")).args[2],"retry");
  }
});
test("tampered payload fails safely, never calls provider",async()=>{
  const {service,calls,emails}=fixture({encryptedPayload:"bad"});await service.cycle();
  assert.equal(emails.length,0);assert.equal(calls.find(c=>c.sql.includes("meeting_finish_notice")).args[2],"failed");
});
test("email disabled still discovers in-app reminders; flag disabled does nothing",async()=>{
  const a=fixture({ready:false});await a.service.cycle();assert.equal(a.calls.length,1);assert.match(a.calls[0].sql,/discover/);
  const b=fixture({enabled:false});await b.service.cycle();assert.equal(b.calls.length,0);
});
test("public stop submits token digest only and rejects malformed inputs",async()=>{
  const {service,calls}=fixture();
  await assert.rejects(service.stopInvitation({token,actor:"123"}),{status:400});
  await assert.rejects(service.stopInvitation({token:"bad"}),{status:400});
  assert.deepEqual(await service.stopInvitation({token}),{processed:true});
  assert.deepEqual(calls[0].args,[digest(token)]);
});
test("public stop handler limits requests and returns generic success",async()=>{
  let count=0;const service={stopInvitation:async()=>{count++;}};
  const handler=createMeetingEmailStopHandler({service,now:()=>100000,maxRequests:1});
  function response(){return {code:200,set(){},status(code){this.code=code;return this;},json(data){this.data=data;return this;}};}
  const a=response();await handler({body:{token}},a);assert.equal(a.code,200);assert.deepEqual(a.data,{success:true,processed:true});
  const b=response();await handler({body:{token}},b);assert.equal(b.code,429);assert.equal(count,1);
});
test("enabled invitation creation encrypts payload and queues in the same transaction, without synchronous provider call",async()=>{
  const calls=[];let sent=0,transactions=0;
  const service=createMeetingInvitationService({
    enabled:()=>true,queueNotifications:()=>true,emailReady:()=>true,secret:()=>key,frontendUrl:origin,
    transact:async work=>{transactions++;return work({query:async(sql,args)=>{
      calls.push({sql,args});
      const result=sql.includes("meeting_create_invitation_link")?{invitationId,expiresAt:authorization.endsAt,deliver:true}:{expiresAt:authorization.endsAt};
      return {rowCount:1,rows:[{result}]};
    }});},
    deliverEmail:async()=>{sent++;return {sent:true};},
  });
  const result=await service.create({role:"student",userId:"42"},meetingId,{kind:"email",email});
  assert.equal(transactions,1);assert.equal(sent,0);assert.equal(calls.length,2);
  assert.match(calls[1].sql,/meeting_register_invitation_notice/);
  const payload=decryptInvitation({origin,key,meetingId,invitationId,encryptedPayload:calls[1].args[4]});
  assert.equal(payload.email,email);assert.equal(digest(payload.token),calls[0].args[3]);
  assert.equal(result.invitationUrl,undefined);
});

test("registered cancellation email identifies the original time and links to meeting history only",()=>{
  const msg=formatNotice({origin,authorization:{...authorization,eventType:"meeting_cancelled"},jobId});
  assert.equal(msg.subject,"Your TuLinkUp meeting has been cancelled");assert.match(msg.html,/Meeting cancelled/);
  assert.match(msg.html,/ORIGINAL MEETING TIME/);assert.match(msg.text,/Original meeting time/);
  assert.match(msg.text,/View my meetings: https:\/\/fixture\.example\.invalid\/meetings/);
  assert.ok(!msg.html.includes("Join meeting"));assert.ok(!msg.text.includes("#token"));assert.equal(msg.inlineMeetingLogo,true);
});
test("external cancellation email contains no bearer token, stop link or join button",()=>{
  const msg=formatNotice({origin,authorization:{...authorization,eventType:"email_cancelled"},jobId,invitation:{email,token}});
  for(const body of [msg.html,msg.text]){
    assert.match(body,/No action is needed/);assert.ok(!body.includes(token));assert.ok(!body.includes("#token"));
    assert.ok(!body.includes("stop=1"));assert.ok(!body.includes("Join meeting"));assert.ok(!body.includes("undefined"));
  }
  assert.ok(!msg.html.includes("href="));assert.equal(msg.inlineMeetingLogo,true);assert.equal(msg.idempotencyKey,"meeting-notice:"+jobId);
});
test("worker sends cancellation email using the same authorization and durable finish path",async()=>{
  const encryptedPayload=encryptInvitation(initial),calls=[],emails=[];let claimed=false;
  const service=createMeetingNotificationService({frontendUrl:origin,key:()=>key,enabled:()=>true,emailReady:()=>true,
    transact:async work=>work({query:async(sql,args)=>{
      calls.push({sql,args});let result;
      if(sql.includes("discover"))result={queued:0};
      else if(sql.includes("claim")){result={job:claimed?null:{jobId,leaseId,meetingId,invitationId,encryptedPayload,eventType:"email_cancelled"}};claimed=true;}
      else if(sql.includes("authorize"))result={...authorization,eventType:"email_cancelled"};
      else if(sql.includes("finish"))result={updated:true};
      return {rowCount:1,rows:[{result}]};
    }}),deliverEmail:async msg=>{emails.push(msg);return {sent:true};}});
  await service.cycle();assert.equal(emails.length,1);assert.ok(!emails[0].html.includes(token));assert.match(emails[0].subject,/cancelled/);
  assert.deepEqual(calls.find(c=>c.sql.includes("authorize")).args,[jobId,leaseId,email,digest(token)]);
  assert.deepEqual(calls.find(c=>c.sql.includes("finish")).args,[jobId,leaseId,"sent"]);
});
