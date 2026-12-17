"use strict";
const {createHash}=require("node:crypto");
const {actor,object,text,uuid,invalid,CourseError}=require("./courseDraftService");
const MAX=3145728,BUCKET="course-submissions";
function courseWork(run,storage,scope){
  const unavailable=()=>new CourseError(503,"Private submission storage unavailable.");
  async function bucket(create){
    let result=await storage.getBucket(BUCKET);
    if(create&&(result.error||!result.data)){
      await storage.createBucket(BUCKET,{public:false,fileSizeLimit:MAX,allowedMimeTypes:["application/pdf"]});
      result=await storage.getBucket(BUCKET);
    }
    if(result.error||result.data?.public!==false)throw unavailable();
    return storage.from(BUCKET);
  }
  return {
    async work(user,course,b){
      const ids=[actor(user),uuid(course),scope];
      switch(b?.action){
        case "list":case "pending":
          object(b,["action","offset"],["activityId"]);
          if(!Number.isInteger(b.offset)||b.offset<0||b.offset>100000)invalid();
          return run("work",[...ids,b.action,b.activityId===undefined?null:uuid(b.activityId),null,null,null,b.offset]);
        case "submit":
          object(b,["action","activityId","submissionId","response"]);
          return run("work",[...ids,"submit",uuid(b.activityId),uuid(b.submissionId),text(b.response,1,6000),null,null]);
        case "grade":case "revise":
          actor(user,true);
          object(b,b.action==="grade"?["action","submissionId","feedback","marks"]:["action","submissionId","feedback"]);
          if(b.action==="grade"&&(!Number.isInteger(b.marks)||b.marks<0||b.marks>1000))invalid();
          return run("work",[...ids,b.action,null,uuid(b.submissionId),text(b.feedback,1,2000),null,b.marks??null]);
        case "download":{
          object(b,["action","submissionId"]);
          const {key}=await run("work",[...ids,"download",null,uuid(b.submissionId),null,null,null]);
          if(typeof key!=="string"||!/^[a-f0-9]{64}\.pdf$/.test(key))throw unavailable();
          const files=await bucket(false);
          const result=await files.createSignedUrl(key,120,{download:"submission.pdf"});
          if(result.error||typeof result.data?.signedUrl!=="string"||!result.data.signedUrl.startsWith("https://"))throw unavailable();
          return {downloadUrl:result.data.signedUrl};
        }
        default:invalid();
      }
    },
    async workPdf(user,course,activity,submission,body){
      const ids=[actor(user),uuid(course),scope],a=uuid(activity),s=uuid(submission);
      if(!Buffer.isBuffer(body)||body.length>MAX||!body.subarray(0,5).equals(Buffer.from("%PDF-"))||
        !body.subarray(-1024).includes(Buffer.from("%%EOF")))invalid();
      const key=createHash("sha256").update(JSON.stringify([...ids,a,s])).update(body).digest("hex")+".pdf";
      const call=action=>run("work",[...ids,action,a,s,null,key,null]);
      const check=await call("check");
      if(check.saved===true)return {saved:true};
      if(check.saved!==false)throw unavailable();
      const files=await bucket(true);
      const result=await files.upload(key,body,{contentType:"application/pdf",upsert:false,cacheControl:"0"});
      if(result.error){
        // An earlier upload may have succeeded before the database request failed.
        const prior=await files.download(key);
        if(prior.error||!prior.data||prior.data.size!==body.length||
          !Buffer.from(await prior.data.arrayBuffer()).equals(body))throw unavailable();
      }
      try{return await call("submit");}
      catch(error){
        // Only remove our new object after a definitive rejection. A timeout
        // may mean that the database committed and the response was lost.
        if(!result.error && [400,403,404,409].includes(error.status)){
          try{await files.remove([key]);}catch{/* Preserve the original fault. */}
        }
        throw error;
      }
    }
  };
}
module.exports={courseWork};
