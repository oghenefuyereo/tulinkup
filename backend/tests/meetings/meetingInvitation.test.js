"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {createHash,createHmac}=require("node:crypto");
const {createMeetingInvitationService}=require("../../src/services/meetingInvitationService");
const actor={role:"student",userId:"42"};
const id="12345678-1234-4234-8234-123456789abc";
const inviteId="12345678-1234-4234-8234-123456789abd";
const origin="https://staging.example.invalid";
const key="aa".repeat(32);
function fixture({enabled=true,emailReady=true,deliver=true,failDelivery=false,secret=key,frontendUrl=origin}={}){
  const calls=[],emails=[];
  const service=createMeetingInvitationService({
    enabled:()=>enabled,secret:()=>secret,frontendUrl,emailReady:()=>emailReady,
    transact:async work=>work({query:async(sql,args)=>{
      calls.push({sql,args});
      let result;
      if(sql.includes("meeting_create_invitation_link"))result={invitationId:inviteId,expiresAt:"2027-01-01T00:00:00Z",deliver};
      else if(sql.includes("meeting_invitation_actor_address"))result={email:"person@example.invalid"};
      else if(sql.includes("meeting_redeem_invitation_link"))result={meetingId:id};
      else if(sql.includes("meeting_list_invitation_links"))result={invitations:[]};
      else if(sql.includes("meeting_revoke_invitation_link"))result={invitationId:inviteId};
      else assert.fail("Unexpected RPC");
      return {rowCount:1,rows:[{result}]};
    }}),
    deliverEmail:async message=>{emails.push(message);if(failDelivery)throw Error("provider failure");return {sent:true};},
  });
  return {service,calls,emails};
}
const sha=t=>createHash("sha256").update(t).digest("hex");
const emailHash=e=>createHmac("sha256",Buffer.from(key,"hex")).update("meeting-invite-email:v1\0"+origin+"\0"+e).digest("hex");
test("share URL has a random fragment token; SQL receives only its digest",async()=>{
  const {service,calls,emails}=fixture();
  const result=await service.create(actor,id,{kind:"share"});
  const url=new URL(result.invitationUrl),token=url.hash.slice(7);
  assert.equal(url.origin,origin);assert.equal(url.pathname,"/meetings/invite");assert.equal(url.search,"");
  assert.match(token,/^[a-f0-9]{64}$/);assert.equal(calls[0].args[3],sha(token));assert.ok(!JSON.stringify(calls).includes(token));
  assert.deepEqual(calls[0].args.slice(4),[null,null]);assert.equal(emails.length,0);
  const second=await service.create(actor,id,{kind:"share"});assert.notEqual(second.invitationUrl,result.invitationUrl);
});
test("email uses verified-origin URL, keyed address digest and static content; no token returned to host",async()=>{
  const {service,calls,emails}=fixture();
  const result=await service.create(actor,id,{kind:"email",email:" Person@Example.Invalid "});
  assert.equal(calls[0].args[4],"person@example.invalid");
  assert.equal(calls[0].args[5],emailHash("person@example.invalid"));
  assert.equal(emails[0].to,"person@example.invalid");
  assert.match(emails[0].text,/https:\/\/staging\.example\.invalid\/meetings\/invite#token=[a-f0-9]{64}/);
  assert.equal(emails[0].idempotencyKey,"meeting-invite:"+inviteId);
  assert.match(emails[0].html,/Join meeting<\/a>/);
  assert.ok(!emails[0].html.includes("MEETING TIME"));
  assert.equal(result.invitationUrl,undefined);assert.equal(result.email,undefined);assert.equal(result.deliver,undefined);
});
test("privacy-suppressed recipient gets no mail and same public result",async()=>{
  const a=fixture(),b=fixture({deliver:false});
  assert.deepEqual(await a.service.create(actor,id,{kind:"email",email:"person@example.invalid"}),await b.service.create(actor,id,{kind:"email",email:"person@example.invalid"}));
  assert.equal(b.emails.length,0);
});
test("provider failure triggers revocation without exposing provider data",async()=>{
  const {service,calls}=fixture({failDelivery:true});
  await assert.rejects(service.create(actor,id,{kind:"email",email:"person@example.invalid"}),{status:503});
  assert.match(calls.at(-1).sql,/meeting_revoke_invitation_link/);
});
test("email off does not disable share links",async()=>{
  const {service,calls}=fixture({emailReady:false});
  await assert.rejects(service.create(actor,id,{kind:"email",email:"person@example.invalid"}),{status:503});
  assert.equal(calls.length,0);assert.ok((await service.create(actor,id,{kind:"share"})).invitationUrl);
});
test("redemption binds account address from trusted database, never client input",async()=>{
  const {service,calls}=fixture(),token="bb".repeat(32);
  assert.deepEqual(await service.redeem(actor,{token}),{meetingId:id});
  assert.match(calls[0].sql,/meeting_invitation_actor_address/);
  assert.deepEqual(calls[1].args,["42",sha(token),emailHash("person@example.invalid")]);
  await assert.rejects(service.redeem(actor,{token,email:"x@example.invalid"}),{status:400});
});
test("invalid token, arbitrary identity, invalid email and extra fields rejected before SQL",async()=>{
  const {service,calls}=fixture();
  await assert.rejects(service.redeem(actor,{token:"bad"}),{status:400});
  await assert.rejects(service.create(actor,id,{kind:"share",userId:"1"}),{status:400});
  await assert.rejects(service.create(actor,id,{kind:"email",email:"x\r\n@y.invalid"}),{status:400});
  await assert.rejects(service.create({role:"admin",userId:"42"},id,{kind:"share"}),{status:403});
  assert.equal(calls.length,0);
});
test("flag disabled, malformed key, unsafe URL fail closed",async()=>{
  for(const [options,status] of [[{enabled:false},404],[{secret:"bad"},503],[{frontendUrl:"https://evil.invalid/path"},503]]){
    const {service,calls}=fixture(options);await assert.rejects(service.create(actor,id,{kind:"share"}),{status});assert.equal(calls.length,0);
  }
});
test("list and revoke use host actor and fixed SQL",async()=>{
  const {service,calls}=fixture();
  assert.deepEqual(await service.list(actor,id),{invitations:[]});
  assert.deepEqual(await service.revoke(actor,id,inviteId,{}),{invitationId:inviteId});
  assert.deepEqual(calls[1].args,["42",id,inviteId]);
});
