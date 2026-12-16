"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {readFile}=require("node:fs/promises");
const {join}=require("node:path");
const {sendEmail}=require("../../src/services/emailService");
const {renderMeetingEmail}=require("../../src/services/meetingEmailTemplate");
const template=renderMeetingEmail({heading:"You're invited",summary:"Join a meeting.",actionLabel:"Join meeting",actionUrl:"https://example.invalid/meetings",accountNote:"Sign in first."});

test("Resend payload embeds the exact bundled PNG under the HTML's content ID; ordinary messages remain unchanged",async t=>{
  const saved={EMAIL_ENABLED:process.env.EMAIL_ENABLED,RESEND_API_KEY:process.env.RESEND_API_KEY,EMAIL_FROM:process.env.EMAIL_FROM,EMAIL_REPLY_TO:process.env.EMAIL_REPLY_TO};
  Object.assign(process.env,{EMAIL_ENABLED:"true",RESEND_API_KEY:"synthetic-key",EMAIL_FROM:"TuLinkUp <sender@example.invalid>"});
  delete process.env.EMAIL_REPLY_TO;
  t.after(()=>{for(const [key,value] of Object.entries(saved))value===undefined?delete process.env[key]:process.env[key]=value;});
  const requests=[];
  t.mock.method(global,"fetch",async (url,options)=>{requests.push({url,options,body:JSON.parse(options.body)});return new Response(JSON.stringify({id:"synthetic-message-id"}),{status:200});});
  const message={to:"person@example.invalid",subject:"Meeting invitation",...template,idempotencyKey:"meeting-notice:example"};
  assert.equal((await sendEmail(message)).sent,true);
  const file=await readFile(join(__dirname,"../../src/assets/tulinkup-email-logo.png"));
  assert.equal(file.subarray(0,8).toString("hex"),"89504e470d0a1a0a");
  assert.ok(file.length<20_000);
  assert.equal(requests[0].url,"https://api.resend.com/emails");
  assert.deepEqual(requests[0].body.attachments,[{filename:"tulinkup-logo.png",content:file.toString("base64"),content_id:"tulinkup-meetings-logo"}]);
  assert.equal(requests[0].options.headers["Idempotency-Key"],message.idempotencyKey);
  await sendEmail({to:message.to,subject:"Ordinary account email",html:"<p>Verify your account</p>",text:"Verify your account"});
  assert.equal(requests[1].body.attachments,undefined);
  await assert.rejects(sendEmail({...message,html:"<p>No matching logo reference</p>"}),{code:"INVALID_EMAIL_CONTENT"});
  assert.equal(requests.length,2);
});
