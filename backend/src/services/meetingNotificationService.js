"use strict";

const {randomBytes,createCipheriv,createDecipheriv,createHmac,createHash}=require("node:crypto");
const {sendEmail}=require("./emailService");
const {renderMeetingEmail}=require("./meetingEmailTemplate");
const {normalizeEmail}=require("../utils/accountEmailAddress");
const {uuid,MeetingError}=require("./meetingsService");

function meetingNotificationsEnabled(){
  return process.env.MEETINGS_ENABLED==="true"&&process.env.MEETINGS_NOTIFICATIONS_ENABLED==="true";
}
function emailConfigured(){
  return process.env.EMAIL_ENABLED==="true"&&Boolean(process.env.RESEND_API_KEY&&process.env.EMAIL_FROM);
}
function validateOrigin(frontendUrl){
  const url=new URL(frontendUrl);
  if(url.username||url.password||url.pathname!=="/"||url.search||url.hash||
    (url.protocol!=="https:"&&!(url.protocol==="http:"&&["localhost","127.0.0.1","[::1]"].includes(url.hostname))))throw Error("Invalid invitation origin.");
  return url.origin;
}
function payloadKey(hex){
  if(typeof hex!=="string"||!/^[a-f0-9]{64}$/i.test(hex))throw Error("Invalid notification encryption key.");
  return createHmac("sha256",Buffer.from(hex,"hex")).update("tulinkup-meeting-notification-payload-v1").digest();
}
function binding(origin,meetingId,invitationId){
  return Buffer.from(JSON.stringify([origin,uuid(meetingId),uuid(invitationId)]),"utf8");
}
function encryptInvitation({origin,meetingId,invitationId,email,token,key}){
  if(!normalizeEmail(email)||!/^[a-f0-9]{64}$/.test(token))throw Error("Invalid invitation payload.");
  const nonce=randomBytes(12),cipher=createCipheriv("aes-256-gcm",payloadKey(key),nonce);
  cipher.setAAD(binding(origin,meetingId,invitationId));
  const encrypted=Buffer.concat([cipher.update(JSON.stringify({email,token}),"utf8"),cipher.final()]);
  return Buffer.concat([nonce,cipher.getAuthTag(),encrypted]).toString("base64url");
}
function decryptInvitation({origin,meetingId,invitationId,encryptedPayload,key}){
  if(typeof encryptedPayload!=="string"||encryptedPayload.length>4096||!/^[A-Za-z0-9_-]+$/.test(encryptedPayload))throw Error("Invalid notification payload.");
  const bytes=Buffer.from(encryptedPayload,"base64url");
  if(bytes.length<29)throw Error("Invalid notification payload.");
  const cipher=createDecipheriv("aes-256-gcm",payloadKey(key),bytes.subarray(0,12));
  cipher.setAAD(binding(origin,meetingId,invitationId));cipher.setAuthTag(bytes.subarray(12,28));
  const data=JSON.parse(Buffer.concat([cipher.update(bytes.subarray(28)),cipher.final()]).toString("utf8"));
  if(!normalizeEmail(data?.email)||!/^[a-f0-9]{64}$/.test(data?.token??""))throw Error("Invalid notification payload.");
  return data;
}
const hash=value=>createHash("sha256").update(value,"utf8").digest("hex");
const RPC=Object.freeze({
  register:"SELECT public.meeting_register_invitation_notice($1::bigint,$2::uuid,$3::uuid,$4::text,$5::text) AS result",
  discover:"SELECT public.meeting_discover_notices() AS result",
  claim:"SELECT public.meeting_claim_notice() AS result",
  authorize:"SELECT public.meeting_authorize_notice($1::uuid,$2::uuid,$3::text,$4::text) AS result",
  finish:"SELECT public.meeting_finish_notice($1::uuid,$2::uuid,$3::text) AS result",
  stop:"SELECT public.meeting_stop_email_invitation($1::text) AS result",
});
async function noticeRpc(client,operation,args=[]){
  if(!Object.hasOwn(RPC,operation))throw Error("Unsupported notification operation.");
  const result=await client.query(RPC[operation],args);
  const value=result.rows?.[0]?.result;
  if(result.rowCount!==1||!value||typeof value!=="object"||Array.isArray(value))throw Error("Invalid notification response.");
  return value;
}
const subjects=Object.freeze({
  meeting_scheduled:"Your TuLinkUp meeting is scheduled",
  meeting_invitation:"You have a TuLinkUp meeting invitation",
  meeting_join_confirmed:"Your TuLinkUp meeting is confirmed",
  meeting_changed:"Your TuLinkUp meeting time has changed",
  meeting_reminder_60:"TuLinkUp meeting reminder: within an hour",
  meeting_reminder_15:"TuLinkUp meeting reminder: starting soon",
  email_invitation:"You have a TuLinkUp meeting invitation",
  email_reminder_15:"TuLinkUp meeting invitation reminder",
  meeting_cancelled:"Your TuLinkUp meeting has been cancelled",
  email_cancelled:"Your TuLinkUp meeting has been cancelled",
});
const noticeCopy=Object.freeze({
  meeting_scheduled:["Your meeting is scheduled", "Your meeting is ready. Open the details to review the time and invite participants.", "View meeting"],
  meeting_invitation:["You're invited to a meeting", "You've been invited to join an online meeting on TuLinkUp.", "Join meeting"],
  meeting_join_confirmed:["Your meeting is confirmed", "Your place in the meeting is confirmed. Open the meeting when it's time to join.", "View meeting"],
  meeting_changed:["Your meeting time has changed", "The meeting has been rescheduled. Please review the updated time below.", "View meeting"],
  meeting_reminder_60:["Your meeting is coming up", "This is a reminder that your TuLinkUp meeting is starting within an hour.", "Join meeting"],
  meeting_reminder_15:["Your meeting is starting soon", "Your TuLinkUp meeting is coming up. Open the meeting when you're ready to join.", "Join meeting"],
  email_invitation:["You're invited to a meeting", "You've been invited to join an online meeting on TuLinkUp.", "Join meeting"],
  email_reminder_15:["Your meeting is starting soon", "You still have an invitation to an upcoming TuLinkUp meeting.", "Join meeting"],
  meeting_cancelled:["Meeting cancelled", "This TuLinkUp meeting has been cancelled and will no longer take place.", "View my meetings"],
  email_cancelled:["Meeting cancelled", "The TuLinkUp meeting you were invited to has been cancelled and will no longer take place.", null],
});
function formatNotice({origin,authorization,invitation,jobId}){
  const {eventType,meetingId,startsAt,endsAt}=authorization;
  if(!Object.hasOwn(subjects,eventType))throw Error("Invalid notification type.");
  const isExternal=eventType.startsWith("email_");
  if(isExternal&&!invitation)throw Error("Missing email invitation.");
  const cancelled=eventType==="meeting_cancelled"||eventType==="email_cancelled";
  // Cancelled external invites are informational only. Never expose a bearer
  // invitation token or a join link in a cancellation email.
  const destination=cancelled?(isExternal?null:origin+"/meetings"):(isExternal?origin+"/meetings/invite#token="+invitation.token+"&email=1":origin+"/meetings/"+uuid(meetingId));
  const stopLink=isExternal&&!cancelled?destination+"&stop=1":null;
  const [heading,summary,actionLabel]=noticeCopy[eventType];
  const content=renderMeetingEmail({heading,summary,startsAt,endsAt,actionLabel,actionUrl:destination,cancelled,
    accountNote:cancelled?"No action is needed. You cannot join this cancelled meeting.":isExternal?"Sign in or create a free TuLinkUp account and verify the invited email address to accept. You can enter the room when the host starts the meeting.":"Sign in to TuLinkUp to access the meeting details and join when the room is open.",
    stopUrl:stopLink});
  return {to:authorization.email,subject:subjects[eventType],...content,idempotencyKey:"meeting-notice:"+uuid(jobId)};
}
function createMeetingNotificationService({transact,frontendUrl,key=()=>process.env.MEETINGS_INVITATION_KEY,enabled=meetingNotificationsEnabled,emailReady=emailConfigured,deliverEmail=sendEmail}){
  const invoke=(op,...args)=>transact(c=>noticeRpc(c,op,args));
  async function processOne(){
    const claim=await invoke("claim"),job=claim.job;
    if(!job)return false;
    const jobId=uuid(job.jobId),leaseId=uuid(job.leaseId);
    let outcome="skipped";
    try{
      const origin=validateOrigin(frontendUrl);
      let invitation=null;
      if(job.invitationId){
        if(!job.encryptedPayload){await invoke("finish",jobId,leaseId,"skipped");return true;}
        invitation=decryptInvitation({origin,meetingId:job.meetingId,invitationId:job.invitationId,encryptedPayload:job.encryptedPayload,key:key()});
      }
      outcome="retry";
      const current=await invoke("authorize",jobId,leaseId,invitation?.email??null,invitation?hash(invitation.token):null);
      outcome="skipped";
      if(current.deliver===true){
        if(!normalizeEmail(current.email))throw Error("Invalid recipient.");
        const email=formatNotice({origin,authorization:current,invitation,jobId});
        outcome="retry";
        const sent=await deliverEmail(email);
        if(sent?.sent===true)outcome="sent";
      }
    }catch{
      // Invalid ciphertext/config is never logged or exposed. Provider failures
      // use bounded retry with a stable provider idempotency key.
      if(outcome!=="retry")outcome="failed";
    }
    await invoke("finish",jobId,leaseId,outcome);
    return true;
  }
  return {
    async cycle(shouldContinue=()=>true){
      if(!enabled())return;
      await invoke("discover");
      if(!emailReady())return;
      for(let n=0;n<20&&shouldContinue();n++)if(!await processOne())break;
    },
    async stopInvitation(body){
      if(!enabled())throw new MeetingError(404,"Email invitations are not available.");
      if(!body||typeof body!=="object"||Object.keys(body).length!==1||typeof body.token!=="string"||!/^[a-f0-9]{64}$/.test(body.token))throw new MeetingError(400,"Invalid invitation.");
      return invoke("stop",hash(body.token));
    },
  };
}
function createMeetingNotificationWorker({service,enabled=meetingNotificationsEnabled,intervalMs=30000}){
  let running=false,timer,active;
  function schedule(delay){
    if(!running)return;
    timer=setTimeout(()=>{
      active=service.cycle(()=>running).catch(()=>console.error("Meeting notification cycle failed.")).finally(()=>{active=null;schedule(intervalMs);});
    },delay);
  }
  return {start(){if(running||!enabled())return;running=true;schedule(0);},async stop(){running=false;clearTimeout(timer);await active;}};
}
module.exports={meetingNotificationsEnabled,emailConfigured,encryptInvitation,decryptInvitation,noticeRpc,formatNotice,createMeetingNotificationService,createMeetingNotificationWorker};
