"use strict";
const {actor,object,uuid,text,choice,invalid}=require("./courseDraftService");
const {validateResourceUrl}=require("./communityPostService");

function portfolioArgs(user,scope,body){
  const action=choice(body?.action,["saved","available","save","share","withdraw","remove"]);
  const args=[actor(user),scope,action,null,null,null,null,null,null,null];
  if(action==="saved"||action==="available"){
    object(body,["action","offset"]);
    if(!Number.isInteger(body.offset)||body.offset<0||body.offset>100000)invalid();
    args[9]=body.offset;
    return args;
  }
  object(body,["action","submissionId","version",...(action==="save"?["title","summary","url"]:action==="share"?["audience"]:[])]);
  args[3]=uuid(body.submissionId);
  args[4]=body.version===null&&action==="save"?null:uuid(body.version);
  if(action==="share")args[8]=choice(body.audience,["followers","community"]);
  if(action==="save"){
    args[5]=text(body.title,1,140);
    args[6]=text(body.summary,1,1500);
    if(body.url!==null){
      try{
        args[7]=validateResourceUrl(body.url);
        const link=new URL(args[7]);
        if(/\/storage\/v1\/object\/sign\/|\/meetings\/invite/i.test(link.pathname)||
          /(?:^|[?&#])(token|access_token|signature|x-amz-signature)=/i.test(link.search+link.hash))invalid();
      }catch{invalid();}
    }
  }
  return args;
}
module.exports={portfolioArgs};
