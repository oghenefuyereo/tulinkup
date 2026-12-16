"use strict";

const {randomBytes,createHash,createHmac}=require("node:crypto");
const {MeetingError,meetingActor,uuid,empty}=require("./meetingsService");
const {sendEmail,escapeHtml}=require("./emailService");
const {normalizeEmail}=require("../utils/accountEmailAddress");
const {encryptInvitation,noticeRpc}=require("./meetingNotificationService");

const RPC=Object.freeze({
  create:"SELECT public.meeting_create_invitation_link($1::bigint,$2::uuid,$3::text,$4::text,$5::text,$6::text) AS result",
  list:"SELECT public.meeting_list_invitation_links($1::bigint,$2::uuid) AS result",
  revoke:"SELECT public.meeting_revoke_invitation_link($1::bigint,$2::uuid,$3::uuid) AS result",
  actorAddress:"SELECT public.meeting_invitation_actor_address($1::bigint) AS result",
  redeem:"SELECT public.meeting_redeem_invitation_link($1::bigint,$2::text,$3::text) AS result",
});
const bad=()=>{throw new MeetingError(400,"Invalid invitation information.");};
const unavailable=()=>{throw new MeetingError(503,"Meeting invitations are temporarily unavailable.");};
const digest=value=>createHash("sha256").update(value,"utf8").digest("hex");
function exact(body,keys){
  if(!body||typeof body!=="object"||Array.isArray(body)||Object.keys(body).length!==keys.length||!keys.every(k=>Object.hasOwn(body,k)))bad();
}
function meetingInvitationsEnabled(){return process.env.MEETINGS_INVITATIONS_ENABLED==="true";}
function createMeetingInvitationService({
  transact,frontendUrl,secret=()=>process.env.MEETINGS_INVITATION_KEY,
  enabled=meetingInvitationsEnabled,deliverEmail=sendEmail,queueNotifications=()=>false,
  emailReady=()=>process.env.EMAIL_ENABLED==="true"&&Boolean(process.env.RESEND_API_KEY&&process.env.EMAIL_FROM),
}){
  function config(){
    if(!enabled())throw new MeetingError(404,"Meeting invitations are not available.");
    const key=secret();
    if(typeof key!=="string"||! /^[a-f0-9]{64}$/i.test(key))unavailable();
    let url;
    try{url=new URL(frontendUrl);}catch{unavailable();}
    if(url.username||url.password||url.pathname!=="/"||url.search||url.hash||
        (url.protocol!=="https:"&&!(url.protocol==="http:"&&["localhost","127.0.0.1","[::1]"].includes(url.hostname))))unavailable();
    return {origin:url.origin,key:Buffer.from(key,"hex")};
  }
  function recipientDigest(email,{origin,key}){
    return createHmac("sha256",key).update("meeting-invite-email:v1\0"+origin+"\0"+email,"utf8").digest("hex");
  }
  async function rpc(client,kind,args){
    const result=await client.query(RPC[kind],args);
    const record=result.rows?.[0]?.result;
    if(result.rowCount!==1||!record||typeof record!=="object"||Array.isArray(record))unavailable();
    return record;
  }
  function normalize(email){
    if(typeof email!=="string")bad();
    const value=normalizeEmail(email);
    if(!value)bad();
    return value.toLowerCase();
  }
  return {
    async create(user,meetingId,body){
      const actor=meetingActor(user),id=uuid(meetingId),cfg=config();
      if(body?.kind==="share")exact(body,["kind"]);
      else if(body?.kind==="email")exact(body,["kind","email"]);
      else bad();
      const kind=body.kind, email=kind==="email"?normalize(body.email):null;
      if(email&&!emailReady())throw new MeetingError(503,"Email invitations are temporarily unavailable.");
      const token=randomBytes(32).toString("hex");
      const queued=queueNotifications();
      const record=await transact(async c=>{
        const created=await rpc(c,"create",[actor,id,kind,digest(token),email,email?recipientDigest(email,cfg):null]);
        if(queued&&email&&created.deliver===true){
          const invitationId=uuid(created.invitationId);
          const payload=encryptInvitation({origin:cfg.origin,meetingId:id,invitationId,email,token,key:cfg.key.toString("hex")});
          const registered=await noticeRpc(c,"register",[actor,id,invitationId,email,payload]);
          return {...created,expiresAt:registered.expiresAt};
        }
        return created;
      });
      const invitationId=uuid(record.invitationId);
      const invitationUrl=cfg.origin+"/meetings/invite#token="+token;
      if(kind==="share")return {invitationId,expiresAt:record.expiresAt,invitationUrl};
      // Same response for suppressed recipients. Never return the email or its token.
      if(!queued&&record.deliver===true){
        try{
          const result=await deliverEmail({
            to:email,subject:"You have a TuLinkUp meeting invitation",
            html:'<p>You have been invited to a meeting on TuLinkUp.</p><p><a href="'+escapeHtml(invitationUrl)+'">Open meeting invitation</a></p><p>Sign in or create a free account and verify your email address to accept. If you were not expecting this invitation, you can ignore this email.</p>',
            text:"You have been invited to a meeting on TuLinkUp.\n\n"+invitationUrl+"\n\nSign in or create a free account and verify your email address to accept. If you were not expecting this invitation, you can ignore this email.",
            idempotencyKey:"meeting-invite:"+invitationId,
          });
          if(result?.sent!==true)unavailable();
        }catch{
          // The provider may have accepted the request before a timeout. Revoke
          // the link if possible; the host can also revoke from the list.
          try{await transact(c=>rpc(c,"revoke",[actor,id,invitationId]));}catch{/* Do not leak delivery data. */}
          throw new MeetingError(503,"Email delivery could not be confirmed. Refresh before retrying.");
        }
      }
      return {invitationId,expiresAt:record.expiresAt};
    },
    async list(user,meetingId){
      const actor=meetingActor(user),id=uuid(meetingId);config();
      return transact(c=>rpc(c,"list",[actor,id]));
    },
    async revoke(user,meetingId,invitationId,body){
      const actor=meetingActor(user),id=uuid(meetingId);config();empty(body);
      return transact(c=>rpc(c,"revoke",[actor,id,uuid(invitationId)]));
    },
    async redeem(user,body){
      const actor=meetingActor(user),cfg=config();exact(body,["token"]);
      if(typeof body.token!=="string"||!/^[a-f0-9]{64}$/.test(body.token))bad();
      return transact(async c=>{
        const address=await rpc(c,"actorAddress",[actor]);
        const email=typeof address.email==="string"?address.email:"";
        if(!email)unavailable();
        const record=await rpc(c,"redeem",[actor,digest(body.token),recipientDigest(email,cfg)]);
        return {meetingId:uuid(record.meetingId)};
      });
    },
  };
}
module.exports={createMeetingInvitationService,meetingInvitationsEnabled};
