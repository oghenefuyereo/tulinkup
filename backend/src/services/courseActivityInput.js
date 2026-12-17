"use strict";
const {object,uuid,text,choice,revision,invalid}=require("./courseDraftService");
function integer(n,min,max){
  if(!Number.isInteger(n)||n<min||n>max)invalid();
  return n;
}
function list(values,min,max){
  if(!Array.isArray(values)||values.length<min||values.length>max)invalid();
  return values;
}
function question(q){
  object(q,["prompt","options","correct"]);
  const options=list(q.options,2,4).map(v=>text(v,1,120));
  if(new Set(options.map(v=>v.toLowerCase())).size!==options.length)invalid();
  return {prompt:text(q.prompt,1,300),options,correct:integer(q.correct,0,options.length-1)};
}
function activityInput(b){
  object(b,["revision","kind","previous","data"]);
  const kind=choice(b.kind,["quiz","assignment","project","final_project"]);
  const params=[revision(b.revision,1),kind,b.previous===null?null:uuid(b.previous)];
  const p=b.data;
  if(p===null){
    if(!params[2])invalid();
    return [...params,null];
  }
  const quiz=kind==="quiz";
  object(p,["title","instructions",...(quiz?["questions","passPercent"]:["criteria","points"])]);
  const clean={title:text(p.title,1,150),instructions:text(p.instructions,quiz?0:1,4000)};
  if(quiz){
    clean.passPercent=integer(p.passPercent,0,100);
    clean.questions=list(p.questions,1,10).map(question);
  }else{
    clean.criteria=text(p.criteria,0,2000);
    clean.points=integer(p.points,1,1000);
  }
  return [...params,JSON.stringify(clean)];
}
function attemptInput(b){
  object(b,["activityId","attemptId","answers"]);
  return [uuid(b.activityId),uuid(b.attemptId),JSON.stringify(list(b.answers,1,10).map(n=>integer(n,0,3)))];
}
module.exports={activityInput,attemptInput};
