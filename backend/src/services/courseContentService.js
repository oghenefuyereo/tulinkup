"use strict";
const {randomUUID}=require("node:crypto");
const {actor,object,text,uuid,revision,choice,invalid,CourseError,mapCourseError}=require("./courseDraftService");
const {createMuxVideoService}=require("./muxVideoService");
const PDF_MAX=3*1024*1024,VIDEO_MAX=500*1024*1024,BUCKET="course-materials";
const providerId=/^[A-Za-z0-9_-]{1,255}$/;
const {activityInput,attemptInput}=require("./courseActivityInput");
const {sessionArgs,liveStatement}=require("./courseLive");
const RPC=Object.freeze({
  analytics:"SELECT public.course_analytics($1::bigint,$2::uuid,$3::text) AS result",
  moderation:"SELECT public.course_owner_moderation($1::bigint,$2::uuid,$3::text,$4::text) AS result",
  report:"SELECT public.course_report($1::bigint,$2::uuid,$3::text,$4::text,$5::text) AS result",
  marketplace:"SELECT public.course_marketplace($1::bigint,$2::uuid,$3::text,$4::text,$5::jsonb) AS result",
  discussion:"SELECT public.course_discussion($1::bigint,$2::uuid,$3::text,$4::text,$5::jsonb) AS result",
  videoLearning:"SELECT public.course_video_learning($1::bigint,$2::uuid,$3::uuid,$4::uuid,$5::text,$6::text,$7::jsonb) AS result",
  notices:"SELECT public.course_notices($1::bigint,$2::uuid,$3::text,$4::text,$5::uuid,$6::text,$7::text,$8::timestamptz,$9::integer) AS result",
  dueNotifications:"SELECT public.course_due_notifications($1::text) AS result",
  gradebook:"SELECT public.course_gradebook($1::bigint,$2::uuid,$3::text,$4::integer) AS result",
  completionPolicy:"SELECT public.course_completion_policy($1::bigint,$2::uuid,$3::text,$4::integer) AS result",
  makeup:"SELECT public.course_makeup($1::bigint,$2::uuid,$3::text,$4::text,$5::uuid,$6::uuid,$7::uuid,$8::text,$9::timestamptz,$10::integer,$11::integer) AS result",
  session:"SELECT public.course_schedule_session($1::bigint,$2::uuid,$3::text,$4::integer,$5::uuid,$6::timestamptz,$7::integer) AS result",
  complete:"SELECT public.course_complete_lesson($1::bigint,$2::uuid,$3::uuid,$4::text) AS result",
  roster:"SELECT public.course_progress_roster($1::bigint,$2::uuid,$3::text,$4::integer) AS result",
  portfolio:"SELECT public.course_portfolio($1::bigint,$2::text,$3::text,$4::uuid,$5::uuid,$6::text,$7::text,$8::text,$9::text,$10::integer) AS result",
  awards:"SELECT public.course_awards($1::bigint,$2::text,$3::integer,$4::uuid,$5::boolean) AS result",
  verify:"SELECT public.course_verify_certificate($1::uuid,$2::text) AS result",
  work:"SELECT public.course_work($1::bigint,$2::uuid,$3::text,$4::text,$5::uuid,$6::uuid,$7::text,$8::text,$9::integer) AS result",
  activity:"SELECT public.course_activity_save($1::bigint,$2::uuid,$3::uuid,$4::integer,$5::text,$6::uuid,$7::jsonb) AS result",
  submitQuiz:"SELECT public.course_quiz_submit($1::bigint,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::jsonb,$7::text) AS result",
  publication:"SELECT public.course_publication($1::bigint,$2::uuid,$3::integer,$4::integer,$5::boolean,$6::text) AS result",
  catalog:"SELECT public.course_catalog($1::bigint,$2::text,$3::text,$4::text,$5::text,$6::integer) AS result",
  overview:"SELECT public.course_overview($1::bigint,$2::uuid,$3::text) AS result",
  enrol:"SELECT public.course_enrol($1::bigint,$2::uuid,$3::text) AS result",
  study:"SELECT public.course_study($1::bigint,$2::uuid,$3::uuid,$4::text) AS result",
  studyMedia:"SELECT public.course_study_media($1::bigint,$2::uuid,$3::uuid,$4::uuid,$5::text) AS result",
  builder:"SELECT public.course_builder($1::bigint,$2::uuid,$3::uuid,$4::text) AS result",
  mutate:"SELECT public.course_content_apply($1::bigint,$2::uuid,$3::integer,$4::text,$5::jsonb) AS result",
  reserve:"SELECT public.course_media_reserve($1::bigint,$2::uuid,$3::uuid,$4::uuid,$5::text,$6::text,$7::bigint,$8::text) AS result",
  attach:"SELECT public.course_media_attach($1::bigint,$2::uuid,$3::uuid,$4::uuid,$5::text,$6::text) AS result",
  remove:"SELECT public.course_media_remove($1::bigint,$2::uuid,$3::uuid,$4::uuid,$5::text) AS result",
  access:"SELECT public.course_media_access($1::bigint,$2::uuid,$3::uuid,$4::uuid,$5::text) AS result",
  claim:"SELECT public.course_media_claim($1::text) AS result",
  finish:"SELECT public.course_media_finish($1::text,$2::uuid,$3::uuid,$4::text,$5::text,$6::text,$7::numeric) AS result"
});
function safeHttps(value){
  const raw=text(value,1,2000);
  let u;try{u=new URL(raw);}catch{invalid();}
  if(u.protocol!=="https:"||u.username||u.password||/\s/.test(raw)||u.href.length>2000)invalid();
  return u.href;
}
function actionData(action,p){
  const specs={
    module_add:["moduleId","title","description"],module_edit:["moduleId","title","description"],
    module_move:["moduleId","direction"],module_delete:["moduleId"],
    lesson_add:["moduleId","lessonId","title","body"],lesson_edit:["lessonId","title","body"],
    lesson_move:["lessonId","direction"],lesson_delete:["lessonId"],
    link_add:["lessonId","linkId","title","url"],link_delete:["lessonId","linkId"]
  };
  if(typeof action!=="string"||!Object.hasOwn(specs,action))invalid();
  object(p,specs[action]);
  const result={};
  for(const key of specs[action]){
    const value=p[key];
    result[key]=key.endsWith("Id")?uuid(value):key==="title"?text(value,1,150):
      key==="description"?text(value,0,1000):key==="body"?text(value,0,10000):
      key==="direction"?choice(value,["up","down"]):safeHttps(value);
  }
  return result;
}
function mediaPath(c,l,m){return [c,l,m].map(uuid).join("/")+".pdf";}
function validateStoredPath(path){
  if(typeof path!=="string"||!/^([a-f0-9-]{36}\/){2}[a-f0-9-]{36}\.pdf$/.test(path))throw new CourseError(503,"Course storage unavailable.");
  return path;
}
function validProviderId(value){if(typeof value!=="string"||!providerId.test(value))throw new Error("Invalid provider resource.");return value;}
function validUploadUrl(value){
  const u=new URL(value);
  if(u.protocol!=="https:"||u.username||u.password)throw new Error("Invalid provider URL.");
  return u.href;
}
function createCourseContentService({database,storage,scope,muxFactory=()=>createMuxVideoService(),newId=randomUUID}){
  // Server-controlled origin, never request input.
  if(typeof scope!=="string"||scope.length<1||scope.length>200||new URL(scope).origin!==scope)throw new TypeError("Course media scope required.");
  let mux;
  const provider=()=>mux??(mux=muxFactory());
  async function run(name,values){
    try{
      const result=await database.query({text:liveStatement(name,RPC[name]),values,query_timeout:10000});
      if(result.rowCount!==1||!result.rows[0]?.result||typeof result.rows[0].result!=="object"||Array.isArray(result.rows[0].result))
        throw new CourseError(503,"Course content unavailable.");
      return result.rows[0].result;
    }catch(error){
      const liveErrors={P0410:[409,"Session time conflict."],P0411:[410,"Enrolment closed."],P0412:[412,"End the active session first."],P0413:[422,"Check live course requirements."],P0414:[503,"Meeting services unavailable."],P0415:[409,"Course approval is required before publishing."]};
      if(Object.hasOwn(liveErrors,error?.code))throw new CourseError(...liveErrors[error.code]);
      if(error?.code==="P0422")throw new CourseError(422,"Complete the course before publishing.");
      if(error?.code==="22P02")throw new CourseError(400,"Check the course information.");
      if(error?.code==="23505")throw new CourseError(409,"Course content already exists. Refresh before retrying.");
      if(error?.code==="P0429")throw new CourseError(429,name==="discussion"?"Discussion limit reached. Unpin an existing discussion or try again later.":"Course content or daily upload limit reached.");
      throw mapCourseError(error);
    }
  }
  const owner=(u,c,l)=>[actor(u,true),uuid(c),uuid(l)];
  async function bucket({create=false}={}){
    // Use a separate private bucket. Never convert or reuse a public bucket.
    let found=await storage.getBucket(BUCKET);
    if((found.error||!found.data)&&create){
      await storage.createBucket(BUCKET,{public:false,allowedMimeTypes:["application/pdf"],fileSizeLimit:PDF_MAX});
      found=await storage.getBucket(BUCKET);
    }
    if(found.error||found.data?.public!==false)throw new CourseError(503,"Private course storage unavailable.");
    return storage.from(BUCKET);
  }
  async function reserve(ids,kind,title,size){
    const id=uuid(newId());
    const reservation=await run("reserve",[...ids,id,kind,title,size,scope]);
    if(reservation.mediaId!==id)throw new CourseError(503,"Media reservation unavailable.");
    return {id,objectKey:reservation.objectKey};
  }
  async function remove(ids,id){return run("remove",[...ids,id,scope]);}
  async function signMedia(access,ids,id){
      if(access.kind==="video"){
        return {kind:"video",...provider().createPlaybackAccess(validProviderId(access.playbackId))};
      }
      if(access.kind!=="pdf"||access.objectKey!==mediaPath(ids[1],ids[2],id))throw new CourseError(503,"Course file unavailable.");
      const files=await bucket();
      const result=await files.createSignedUrl(access.objectKey,120,{download:true});
      if(result.error||typeof result.data?.signedUrl!=="string")throw new CourseError(503,"Course file unavailable.");
      return {kind:"pdf",downloadUrl:validUploadUrl(result.data.signedUrl)};
  }
  return {
    ...require("./courseWork").courseWork(run,storage,scope),
    ...require("./coursePhase9").phase9Methods(run,scope),
    ...require("./coursePhase10").phase10Methods(run,scope),
    ...require("./coursePhase11").phase11Methods(run,scope),
    ...require("./coursePhase12").phase12Methods(run,scope),
    ...require("./coursePhase14").phase14Methods(run,scope),
    signAdminMedia(access,c,l,m){return signMedia(access,[null,uuid(c),uuid(l)],uuid(m));},
    ...require("./coursePhase13").phase13Methods(run,scope,access=>({kind:"video",...provider().createPlaybackAccess(validProviderId(access.playbackId))})),
    session(u,c,b){return run("session",sessionArgs(u,c,scope,b));},
    complete(u,c,b){
      object(b,["lessonId"]);
      return run("complete",[actor(u),uuid(c),uuid(b.lessonId),scope]);
    },
    roster(u,c,b){
      object(b,["offset"]);
      if(revision(b.offset,0)>100000)invalid();
      return run("roster",[actor(u,true),uuid(c),scope,b.offset]);
    },
    portfolio(u,b){return run("portfolio",require("./coursePortfolio").portfolioArgs(u,scope,b));},
    awards(u,b){
      object(b,["offset"],["certificateId","shared"]);
      if(revision(b.offset,0)>100000)invalid();
      const update=Object.hasOwn(b,"certificateId");
      if(update?typeof b.shared!=="boolean":Object.hasOwn(b,"shared"))invalid();
      return run("awards",[actor(u),scope,b.offset,update?uuid(b.certificateId):null,update?b.shared:null]);
    },
    async verify(id){
      const {name,title,issuedAt}=await run("verify",[uuid(id),scope]);
      return {id:uuid(id),name,title,issuedAt};
    },
    activity(u,c,l,b){
      return run("activity",[...owner(u,c,l),...activityInput(b)]);
    },
    submitQuiz(u,c,l,b){
      return run("submitQuiz",[actor(u),uuid(c),uuid(l),...attemptInput(b),scope]);
    },
    publication(u,c,b){
      const id=actor(u,true);
      object(b,["revision","contentRevision","publish"]);
      if(typeof b.publish!=="boolean")invalid();
      return run("publication",[id,uuid(c),revision(b.revision,1),revision(b.contentRevision,1),b.publish,scope]);
    },
    catalog(u,q={}){
      object(q,[],["view","q","level","offset"]);
      const view=choice(q.view??"discover",["discover","learning","teaching","wishlist"]);
      const offset=q.offset??"0";
      if(typeof offset!=="string"||!/^(0|[1-9][0-9]{0,5})$/.test(offset)||Number(offset)>100000)invalid();
      return run("catalog",[actor(u,view==="teaching"),scope,view,text(q.q??"",0,100),
        choice(q.level??"",["","all","beginner","intermediate","advanced"]),Number(offset)]);
    },
    overview(u,c){return run("overview",[actor(u),uuid(c),scope]);},
    enrol(u,c,b){object(b,[]);return run("enrol",[actor(u),uuid(c),scope]);},
    study(u,c,b){
      object(b,[],["lessonId"]);
      return run("study",[actor(u),uuid(c),b.lessonId===undefined?null:uuid(b.lessonId),scope]);
    },
    async studyMedia(u,c,l,m){
      const ids=[actor(u),uuid(c),uuid(l)],id=uuid(m);
      const access=await run("studyMedia",[...ids,id,scope]);
      return signMedia(access,ids,id);
    },
    builder(u,c,q={}){
      object(q,[],["lessonId"]);
      return run("builder",[actor(u,true),uuid(c),q.lessonId===undefined?null:uuid(q.lessonId),scope]);
    },
    mutate(u,c,b){
      const a=actor(u,true);object(b,["revision","action","data"]);
      return run("mutate",[a,uuid(c),revision(b.revision,1),b.action,JSON.stringify(actionData(b.action,b.data))]);
    },
    async video(u,c,l,b){
      const ids=owner(u,c,l);object(b,["sizeBytes","title"]);
      if(!Number.isSafeInteger(b.sizeBytes)||b.sizeBytes<1||b.sizeBytes>VIDEO_MAX)invalid();
      const title=text(b.title,1,150);
      // Authorization + persistent quota before provider use.
      const {id}=await reserve(ids,"video",title,b.sizeBytes);
      let uploadId;
      try{
        const upload=await provider().createDirectUpload(id,{course:true});
        uploadId=validProviderId(upload.uploadId);
        const uploadUrl=validUploadUrl(upload.uploadUrl);
        const attached=await run("attach",[...ids,id,scope,uploadId]);
        if(attached.state!=="uploading"||attached.mediaId!==id)throw new Error("Upload attachment unavailable.");
        return {media:attached,uploadUrl};
      }catch{
        // URL was never exposed to the client. A provider upload which could
        // not be attached is cancelled best-effort; its short unused URL expires.
        if(uploadId)try{await provider().cancelUpload(uploadId);}catch{}
        try{await remove(ids,id);}catch{}
        throw new CourseError(503,"Unable to initialize video upload. Refresh before retrying.");
      }
    },
    async pdf(u,c,l,body,encodedTitle){
      const ids=owner(u,c,l);
      let title;try{title=text(decodeURIComponent(encodedTitle??""),1,150);}catch{invalid();}
      if(!Buffer.isBuffer(body)||body.length<5||body.length>PDF_MAX||body.subarray(0,5).toString("ascii")!=="%PDF-")invalid();
      const reservation=await reserve(ids,"pdf",title,body.length);
      const {id,objectKey}=reservation;
      if(objectKey!==mediaPath(ids[1],ids[2],id))throw new CourseError(503,"Course storage unavailable.");
      try{
        const files=await bucket({create:true});
        const result=await files.upload(objectKey,body,{contentType:"application/pdf",upsert:false,cacheControl:"0"});
        if(result.error)throw new Error("Upload failed.");
        const attached=await run("attach",[...ids,id,scope,null]);
        if(attached.state!=="ready"||attached.mediaId!==id)throw new Error("Storage attachment unavailable.");
        return {media:attached};
      }catch{
        try{await remove(ids,id);}catch{}
        throw new CourseError(503,"Unable to save PDF. Refresh before retrying.");
      }
    },
    remove(u,c,l,m,b){object(b??{},[]);return remove(owner(u,c,l),uuid(m));},
    async access(u,c,l,m){
      const ids=owner(u,c,l),id=uuid(m);
      const access=await run("access",[...ids,id,scope]);
      return signMedia(access,ids,id);
    },
    claim(){return run("claim",[scope]);},
    finish(job,outcome,{asset=null,playback=null,duration=null}={}){
      return run("finish",[scope,uuid(job.mediaId),uuid(job.lease),outcome,asset,playback,duration]);
    },
    async process(job){
      uuid(job.mediaId);uuid(job.lease);
      if(job.state==="cleanup"){
        if(job.kind==="pdf"){
          // Missing bucket/object is harmless only when the bucket is known
          // not to exist. Other errors retain the cleanup job for retry.
          const found=await storage.getBucket(BUCKET);
          if(found.error){
            const code=String(found.error.statusCode??found.error.status??"");
            if(code==="404")return {outcome:"cleaned"};
            throw new Error("Storage lookup failed.");
          }
          if(found.data?.public!==false)throw new Error("Unsafe course bucket.");
          const result=await storage.from(BUCKET).remove([validateStoredPath(job.objectKey)]);
          if(result.error)throw new Error("Cleanup failed.");
        }else if(job.kind==="video"){
          const p=provider();
          if(job.assetId){await p.deleteAsset(validProviderId(job.assetId));}
          else if(job.uploadId){
            const id=validProviderId(job.uploadId);
            const settled=new Set(["cancelled","timed_out","errored"]);
            async function settledOrDelete(upload){
              if(!upload)return true;
              if(upload.asset_id){await p.deleteAsset(validProviderId(upload.asset_id));return true;}
              return settled.has(upload.status);
            }
            if(!await settledOrDelete(await p.getUpload(id))){
              try{await p.cancelUpload(id);}catch{}
              if(!await settledOrDelete(await p.getUpload(id)))throw new Error("Provider cleanup pending.");
            }
          }
        }else throw new Error("Invalid course media kind.");
        return {outcome:"cleaned"};
      }
      if(job.state!=="uploading"||job.kind!=="video")throw new Error("Invalid course media job.");
      const p=provider(),upload=await p.getUpload(validProviderId(job.uploadId));
      if(!upload||["errored","cancelled","timed_out"].includes(upload.status))return {outcome:"fail"};
      if(!upload.asset_id)return {outcome:"wait"};
      const assetId=validProviderId(upload.asset_id);
      const asset=await p.getAsset(assetId);
      if(!asset||asset.status==="errored")return {outcome:"fail"};
      if(asset.status!=="ready")return {outcome:"wait"};
      // The upload-to-asset association is from the provider, never from the
      // browser. Check the separate course reference and signed-only policy.
      const playback=asset.playback_ids;
      if(asset.id!==assetId||asset.passthrough!=="course:"+job.mediaId||
        !Array.isArray(playback)||!playback.length||!playback.every(x=>x?.policy==="signed"&&typeof x.id==="string"&&providerId.test(x.id))||
        typeof asset.duration!=="number"||!Number.isFinite(asset.duration)||asset.duration<=0||asset.duration>7200||
        !Array.isArray(asset.tracks)||!asset.tracks.some(track=>track?.type==="video"))return {outcome:"fail"};
      return {outcome:"ready",asset:assetId,playback:playback[0].id,duration:Math.max(.001,Math.round(asset.duration*1000)/1000)};
    }
  };
}
module.exports={createCourseContentService,actionData,PDF_MAX,VIDEO_MAX};
