"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {createCourseContentService,actionData,PDF_MAX,VIDEO_MAX}=require("../../src/services/courseContentService");
const {createCourseMediaWorker}=require("../../src/workers/courseMediaWorker");
const {actor}=require("../../src/services/courseDraftService");
const c="11111111-1111-4111-8111-111111111111",l="22222222-2222-4222-8222-222222222222",m="33333333-3333-4333-8333-333333333333",lease="44444444-4444-4444-8444-444444444444";
const scope="https://staging.example.test",t={role:"tutor",userId:"9007199254740993"};
const path=c+"/"+l+"/"+m+".pdf";
const job={mediaId:m,lease,state:"uploading",kind:"video",uploadId:"upload"};
const readyAsset={id:"asset",status:"ready",passthrough:"course:"+m,playback_ids:[{id:"playback",policy:"signed"}],duration:300,tracks:[{type:"video"}]};
function fixture({rpc={},mux={},storage={},files={},publicBucket=false}={}){
  const calls=[];
  const record=(name,...args)=>calls.push([name,...args]);
  const get=(name,def)=>(...args)=>{record(name,...args);return Object.hasOwn(rpc,name)?rpc[name](...args):def(...args);};
  const handlers={
    builder:get("builder",()=>({revision:1,modules:[],lesson:null})),
    content_apply:get("content_apply",()=>({revision:2})),
    media_reserve:get("media_reserve",(...args)=>({mediaId:args[3],objectKey:args[4]==="pdf"?path:null})),
    media_attach:get("media_attach",(...args)=>({mediaId:m,state:args[5]?"uploading":"ready"})),
    media_remove:get("media_remove",()=>({removed:true})),
    media_access:get("media_access",()=>({kind:"pdf",objectKey:path})),
    media_claim:get("media_claim",()=>({job:null})),
    media_finish:get("media_finish",()=>({updated:true}))
  };
  const provider={
    createDirectUpload:async(...args)=>{record("create",...args);return {uploadId:"upload",uploadUrl:"https://uploads.example.test/file"};},
    cancelUpload:async id=>record("cancel",id),
    getUpload:async id=>{record("getUpload",id);return {status:"asset_created",asset_id:"asset"};},
    getAsset:async id=>{record("getAsset",id);return readyAsset;},
    deleteAsset:async id=>record("deleteAsset",id),
    createPlaybackAccess:id=>{record("sign",id);return {playbackUrl:"https://stream.mux.com/"+id+".m3u8?token=test"};},
    ...mux
  };
  const bucket={
    upload:async(...args)=>{record("upload",...args);return {data:{path}};},
    createSignedUrl:async(...args)=>{record("signPdf",...args);return {data:{signedUrl:"https://storage.example.test/file?token=test"}};},
    remove:async paths=>{record("removeFile",paths);return {data:[]};},...files
  };
  const store={
    getBucket:async name=>{record("getBucket",name);return {data:{public:publicBucket}};},
    createBucket:async(...args)=>{record("createBucket",...args);return {data:{name:"course-materials"}};},
    from:name=>{record("from",name);return bucket;},...storage
  };
  const database={query:async({text,values,query_timeout})=>{
    const fn=text.match(/public\.course_(\w+)\(/)?.[1];assert.ok(fn);
    assert.equal(query_timeout,10000);
    return {rowCount:1,rows:[{result:await handlers[fn](...values)}]};
  }};
  return {service:createCourseContentService({database,storage:store,scope,muxFactory:()=>provider,newId:()=>m}),calls};
}
const denied=code=>()=>{throw Object.assign(new Error("private diagnostic"),{code});};
const names=calls=>calls.map(c=>c[0]);
test("Builder uses exact authenticated bigint, draft UUID and environment",async()=>{const {service,calls}=fixture();await service.builder(t,c,{lessonId:l});assert.deepEqual(calls,[["builder",t.userId,c,l,scope]]);});
test("Student or forged actor cannot enter builder",()=>{const {service,calls}=fixture();assert.throws(()=>service.builder({role:"student",userId:"2"},c),{status:403});assert.throws(()=>actor({role:"tutor",userId:9007199254740993},true),{status:403});assert.deepEqual(calls,[]);});
test("Builder rejects actor and scope query injection",()=>{const {service}=fixture();assert.throws(()=>service.builder(t,c,{actorId:"2"}),{status:400});assert.throws(()=>service.builder(t,c,{scope:"other"}),{status:400});});
test("Mutation validates explicit structure and passes parameterized values",async()=>{const {service,calls}=fixture();await service.mutate(t,c,{revision:1,action:"lesson_edit",data:{lessonId:l,title:"  A title  ",body:"A note"}});assert.equal(calls[0][4],"lesson_edit");assert.deepEqual(JSON.parse(calls[0][5]),{lessonId:l,title:"A title",body:"A note"});});
test("Invalid content actions, payloads, revisions and URL protocols fail",()=>{const {service,calls}=fixture();for(const [action,data] of [["publish",{}],["module_add",{moduleId:m,title:" ",description:""}],["lesson_edit",{lessonId:l,title:"A",body:"A",actorId:"2"}],["module_move",{moduleId:m,direction:"left"}],["link_add",{lessonId:l,linkId:m,title:"A",url:"javascript:alert(1)"}],["link_add",{lessonId:l,linkId:m,title:"A",url:"https://name:pw@example.test/"}]])assert.throws(()=>service.mutate(t,c,{revision:1,action,data}),{status:400});assert.throws(()=>service.mutate(t,c,{revision:0,action:"lesson_delete",data:{lessonId:l}}),{status:400});assert.deepEqual(calls,[]);});
test("All ten action shapes accepted and URLs canonicalized",()=>{const cases={module_add:{moduleId:m,title:"A",description:""},module_edit:{moduleId:m,title:"A",description:""},module_move:{moduleId:m,direction:"up"},module_delete:{moduleId:m},lesson_add:{moduleId:m,lessonId:l,title:"A",body:""},lesson_edit:{lessonId:l,title:"A",body:""},lesson_move:{lessonId:l,direction:"down"},lesson_delete:{lessonId:l},link_add:{lessonId:l,linkId:m,title:"A",url:"https://example.test"},link_delete:{lessonId:l,linkId:m}};for(const [action,data] of Object.entries(cases))assert.deepEqual(actionData(action,data),action==="link_add"?{...data,url:"https://example.test/"}:data);});
test("Database errors become safe bounded errors",async()=>{for(const [code,status] of [["P0409",409],["P0429",429],["42501",403],["P0404",404],["23505",409],["22P02",400],["XX000",503]]){const {service}=fixture({rpc:{builder:denied(code)}});await assert.rejects(service.builder(t,c),e=>e.status===status&&!e.message.includes("private diagnostic"));}});
test("Video upload reserves first and attaches provider ID before exposing URL",async()=>{const {service,calls}=fixture();const x=await service.video(t,c,l,{sizeBytes:300,title:"Lesson.mp4"});assert.equal(x.media.state,"uploading");assert.deepEqual(names(calls),["media_reserve","create","media_attach"]);assert.deepEqual(calls[1],["create",m,{course:true}]);assert.deepEqual(calls[2].slice(-2),[scope,"upload"]);});
test("Unauthorized or over-quota video request never reaches provider",async()=>{for(const code of ["42501","P0404","P0429"]){const {service,calls}=fixture({rpc:{media_reserve:denied(code)}});await assert.rejects(service.video(t,c,l,{sizeBytes:300,title:"A"}));assert.deepEqual(names(calls),["media_reserve"]);}});
test("Video request size bounds and forged URL rejected",async()=>{const {service,calls}=fixture();for(const sizeBytes of [0,-1,VIDEO_MAX+1,0.1,"1"])await assert.rejects(service.video(t,c,l,{sizeBytes,title:"A"}),{status:400});await assert.rejects(service.video(t,c,l,{sizeBytes:1,title:"A",uploadUrl:"https://example.test"}),{status:400});assert.deepEqual(calls,[]);});
test("Provider attachment failure cancels unused upload and schedules cleanup",async()=>{const {service,calls}=fixture({rpc:{media_attach:denied("P0409")}});await assert.rejects(service.video(t,c,l,{sizeBytes:300,title:"A"}),{status:503});assert.deepEqual(names(calls),["media_reserve","create","media_attach","cancel","media_remove"]);});
test("PDF reservation, private storage and exact PDF bytes required before ready",async()=>{const {service,calls}=fixture();const pdf=Buffer.from("%PDF-1.7\n");await service.pdf(t,c,l,pdf,"Lesson%20notes.pdf");assert.deepEqual(names(calls),["media_reserve","getBucket","from","upload","media_attach"]);assert.equal(calls[0][6],"Lesson notes.pdf");assert.deepEqual(calls[3],["upload",path,pdf,{contentType:"application/pdf",upsert:false,cacheControl:"0"}]);});
test("PDF rejects invalid magic, oversized bytes and invalid filename",async()=>{const {service,calls}=fixture();for(const [body,title] of [[Buffer.from("not PDF"),"notes"],[Buffer.alloc(PDF_MAX+1),"notes"],[Buffer.from("%PDF-"),"%xx"]])await assert.rejects(service.pdf(t,c,l,body,title),{status:400});assert.deepEqual(calls,[]);});
test("Missing bucket created private with bounded PDF MIME and size",async()=>{let count=0,opts;const {service}=fixture({storage:{getBucket:async()=>++count===1?{error:{status:404}}:{data:{public:false}},createBucket:async(n,o)=>{assert.equal(n,"course-materials");opts=o;}}});await service.pdf(t,c,l,Buffer.from("%PDF-"),"notes");assert.deepEqual(opts,{public:false,allowedMimeTypes:["application/pdf"],fileSizeLimit:PDF_MAX});});
test("Existing public bucket never reused",async()=>{const {service,calls}=fixture({publicBucket:true});await assert.rejects(service.pdf(t,c,l,Buffer.from("%PDF-"),"notes"),{status:503});assert.deepEqual(names(calls),["media_reserve","getBucket","media_remove"]);});
test("PDF access uses exact stored path and a short download-only URL",async()=>{const {service,calls}=fixture();assert.equal((await service.access(t,c,l,m)).kind,"pdf");assert.deepEqual(calls.at(-1),["signPdf",path,120,{download:true}]);});
test("Access denied by database or mismatched object never signs anything",async()=>{for(const rpc of [{media_access:denied("P0404")},{media_access:()=>({kind:"pdf",objectKey:"another/path.pdf"})}]){const {service,calls}=fixture({rpc});await assert.rejects(service.access(t,c,l,m));assert.deepEqual(names(calls),["media_access"]);}});
test("Ready video access signs provider playback ID only after RPC",async()=>{const {service,calls}=fixture({rpc:{media_access:()=>({kind:"video",playbackId:"playback"})}});assert.equal((await service.access(t,c,l,m)).kind,"video");assert.deepEqual(names(calls),["media_access","sign"]);});
test("Worker verifies signed course video metadata",async()=>{const {service}=fixture();assert.deepEqual(await service.process(job),{outcome:"ready",asset:"asset",playback:"playback",duration:300});});
test("Worker fails public, mismatched, invalid duration or audio-only assets",async()=>{for(const patch of [{id:"wrong"},{passthrough:m},{playback_ids:[{id:"x",policy:"public"}]},{playback_ids:[{id:123,policy:"signed"}]},{duration:7201},{duration:0},{tracks:[{type:"audio"}]}]){const {service}=fixture({mux:{getAsset:async()=>({...readyAsset,...patch})}});assert.deepEqual(await service.process(job),{outcome:"fail"});}});
test("Worker waits for provider processing and fails missing or errored assets",async()=>{for(const [payload,outcome] of [[{status:"preparing"},"wait"],[null,"fail"],[{status:"errored"},"fail"]]){const {service}=fixture({mux:{getAsset:async()=>payload}});assert.deepEqual(await service.process(job),{outcome});}});
test("Worker can clean uploaded videos and PDFs",async()=>{const {service,calls}=fixture();assert.deepEqual(await service.process({...job,state:"cleanup",assetId:"asset"}),{outcome:"cleaned"});assert.deepEqual(await service.process({...job,state:"cleanup",kind:"pdf",objectKey:path}),{outcome:"cleaned"});assert.ok(calls.some(x=>x[0]==="deleteAsset"));assert.deepEqual(calls.at(-1),["removeFile",[path]]);});
test("Cleanup retries instead of treating provider or storage errors as deleted",async()=>{const {service}=fixture({files:{remove:async()=>({error:{status:500}})},mux:{getUpload:async()=>({status:"waiting"})}});await assert.rejects(service.process({...job,state:"cleanup"}));await assert.rejects(service.process({...job,state:"cleanup",kind:"pdf",objectKey:path}));});
test("Worker claim and finish are environment and lease bound",async()=>{const {service,calls}=fixture();await service.claim();await service.finish(job,"ready",{asset:"asset",playback:"playback",duration:300});assert.deepEqual(calls,[["media_claim",scope],["media_finish",scope,m,lease,"ready","asset","playback",300]]);});
test("A worker provider failure records retry instead of losing job",async()=>{const outcomes=[];let claimed=false,resolveFinished;const finished=new Promise(resolve=>{resolveFinished=resolve;});const worker=createCourseMediaWorker({service:{claim:async()=>({job:claimed?null:(claimed=true,job)}),process:async()=>{throw new Error("provider");},finish:async(_,outcome)=>{outcomes.push(outcome);resolveFinished();}}});worker.start();await finished;await worker.stop();assert.deepEqual(outcomes,["retry"]);});
test("Actual Mux request keeps private course recordings separate from Community",async()=>{
  const {generateKeyPairSync}=require("node:crypto");
  const {createMuxVideoService}=require("../../src/services/muxVideoService");
  const {privateKey}=generateKeyPairSync("rsa",{modulusLength:2048});
  const p=createMuxVideoService({env:{MUX_TOKEN_ID:"test",MUX_TOKEN_SECRET:"test",MUX_SIGNING_KEY_ID:"key",
    MUX_SIGNING_PRIVATE_KEY:Buffer.from(privateKey.export({type:"pkcs8",format:"pem"})).toString("base64"),FRONTEND_URL:scope},
    fetchImpl:async(url,options)=>{
      assert.equal(url,"https://api.mux.com/video/v1/uploads");
      const body=JSON.parse(options.body);
      assert.equal(body.new_asset_settings.passthrough,"course:"+m);
      assert.deepEqual(body.new_asset_settings.playback_policies,["signed"]);
      assert.equal(body.cors_origin,scope);
      return new Response(JSON.stringify({data:{id:"upload",url:"https://uploads.example.test/file"}}),{status:201});
    }});
  assert.equal((await p.createDirectUpload(m,{course:true})).uploadId,"upload");
});
