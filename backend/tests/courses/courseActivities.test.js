"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {randomUUID}=require("node:crypto");
const {createCourseContentService}=require("../../src/services/courseContentService");
const {createCourseRoutes}=require("../../src/routes/courseRoutes");
const {activityInput,attemptInput}=require("../../src/services/courseActivityInput");
const course=randomUUID(),lesson=randomUUID(),activity=randomUUID(),scope="https://staging.example.test";
const tutor={role:"tutor",userId:"9007199254740996"},student={role:"student",userId:3};
const q={prompt:"Which file scales without pixelation?",options:["SVG","JPEG"],correct:0};
const quiz={title:" Design essentials ",instructions:"",questions:[q],passPercent:70};
const assignment={title:"Poster",instructions:"Create a poster",criteria:"Legibility",points:30};
const body={kind:"quiz",revision:3,previous:null,data:quiz};
const attempt={activityId:activity,attemptId:randomUUID(),answers:[0]};
function fixture(code){
  const calls=[];
  const database={query:async query=>{
    calls.push(query);
    if(code)throw Object.assign(new Error("private diagnostic"),{code});
    return {rowCount:1,rows:[{result:{score:1,points:1,passed:true}}]};
  }};
  return {calls,service:createCourseContentService({database,scope})};
}
test("Tutor draft mutation uses session ID, lesson, revision and validated private questions",async()=>{
  const {service,calls}=fixture();
  await service.activity(tutor,course,lesson,body);
  assert.match(calls[0].text,/public\.course_activity_save/);
  assert.deepEqual(calls[0].values.slice(0,6),[tutor.userId,course,lesson,3,"quiz",null]);
  assert.deepEqual(JSON.parse(calls[0].values[6]),{...quiz,title:"Design essentials"});
});
test("Only tutors may request activity writes and authors cannot supply another ID",()=>{
  const {service,calls}=fixture();
  for(const user of [student,{role:"admin",userId:5},null])assert.throws(()=>service.activity(user,course,lesson,body),{status:403});
  for(const patch of [{revision:0},{tutorId:4},{scope},{previous:"bad"},{kind:"publish"},{data:null}])
    assert.throws(()=>service.activity(tutor,course,lesson,{...body,...patch}),{status:400});
  assert.equal(calls.length,0);
});
test("Edits require a valid version and removals use SQL NULL",()=>{
  assert.equal(activityInput({...body,previous:activity})[2],activity);
  assert.deepEqual(activityInput({...body,previous:activity,data:null}),[3,"quiz",activity,null]);
});
for(const kind of ["assignment","project","final_project"])test(kind+" supports a brief, criteria and max points",()=>{
  const v=activityInput({...body,kind,data:assignment});
  assert.equal(v[1],kind);assert.deepEqual(JSON.parse(v[3]),assignment);
  for(const patch of [{points:-1},{points:1001},{points:0.5},{criteria:"a".repeat(2001)},{instructions:" "},{questions:[q]}])
    assert.throws(()=>activityInput({...body,kind,data:{...assignment,...patch}}),{status:400});
});
test("Quiz rejects malformed, duplicate and oversized questions",()=>{
  for(const patch of [{prompt:" "},{prompt:"p".repeat(301)},{correct:-1},{correct:2},{correct:"0"},{options:["a"]},{options:["a","A "]},{options:["","b"]},{options:["a","b","c","d","e"]},{options:["a","x".repeat(121)]},{score:1}]){
    assert.throws(()=>activityInput({...body,data:{...quiz,questions:[{...q,...patch}]}}),{status:400});
  }
});
test("Quiz question count and pass threshold are bounded",()=>{
  for(const patch of [{questions:[]},{questions:Array(11).fill(q)},{passPercent:-1},{passPercent:101},{passPercent:70.5},{passPercent:"70"},{points:100}])
    assert.throws(()=>activityInput({...body,data:{...quiz,...patch}}),{status:400});
  for(const passPercent of [0,100])assert.doesNotThrow(()=>activityInput({...body,data:{...quiz,questions:Array(10).fill(q),passPercent}}));
});
test("Quiz submission binds authenticated learner and trusted scope",async()=>{
  const {service,calls}=fixture();
  const result=await service.submitQuiz(student,course,lesson,attempt);
  assert.match(calls[0].text,/public\.course_quiz_submit/);
  assert.deepEqual(calls[0].values,["3",course,lesson,activity,attempt.attemptId,"[0]",scope]);
  assert.deepEqual(result,{score:1,points:1,passed:true});
});
test("Clients cannot submit scores, impersonate learners or provide malformed answers",()=>{
  for(const patch of [{score:1},{passed:true},{scope},{userId:5},{attemptId:null},{activityId:"bad"},{answers:[]},{answers:[null]},{answers:[true]},{answers:[-1]},{answers:[4]},{answers:["0"]},{answers:Array(11).fill(1)}]){
    assert.throws(()=>attemptInput({...attempt,...patch}),{status:400});
  }
});
test("Feedback handles unavailable, blocked and stale attempts without diagnostics",async()=>{
  for(const [code,status] of [["42501",403],["22023",400],["P0404",404],["P0409",409]]){
    const {service}=fixture(code);
    await assert.rejects(service.submitQuiz(student,course,lesson,attempt),err=>err.status===status&&!err.message.includes("diagnostic"));
  }
});
test("Activity routes use protected middleware and session actor",async()=>{
  const posts=new Map(),middleware=[],protect=()=>{},limiter=()=>{};
  const router={use:f=>middleware.push(f),post:(p,f)=>posts.set(p,f),patch(){},get(){}};
  const {service,calls}=fixture();
  createCourseRoutes({router,protect,limiter,service:{},content:service,rawPdf:()=>{}});
  assert.deepEqual(middleware.slice(1),[protect,limiter]);
  const res={status(){return this;},json(x){return x;}};
  for(const [name,user,payload] of [["activity",tutor,body],["submit-quiz",student,attempt]]){
    const response=await posts.get("/:courseId/lessons/:lessonId/"+name)({user,params:{courseId:course,lessonId:lesson},body:payload},res);
    assert.equal(response.success,true);assert.equal(calls.at(-1).values[0],String(user.userId));
  }
});
