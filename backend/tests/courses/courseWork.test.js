"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {randomUUID}=require("node:crypto");
const {createCourseContentService}=require("../../src/services/courseContentService");
const c=randomUUID(),a=randomUUID(),s=randomUUID(),u={userId:4,role:"student"},t={userId:5,role:"tutor"};
const scope="https://example.test",pdf=Buffer.from("%PDF-1.7\n%%EOF");
const body={action:"submit",activityId:a,submissionId:s,response:" Flyer "};
function setup({deny=false,duplicate=false,publicBucket=false,already=false,key="a".repeat(64)+".pdf"}={}){
  const events=[];
  const database={query:async({text,values})=>{
    assert.match(text,/public.course_work\(/);events.push(values);
    if(deny)throw Object.assign(new Error("private"),{code:"42501"});
    return {rowCount:1,rows:[{result:values[3]==="download"?{key}:{saved:already||values[3]!=="check"}}]};
  }};
  const storage={getBucket:async name=>{assert.equal(name,"course-submissions");return {data:{public:publicBucket}};},
    from:()=>({upload:async(k,v,o)=>{events.push("upload");assert.equal(o.upsert,false);return {error:duplicate};},
      download:async()=>({data:new Blob([pdf])}),createSignedUrl:async(k,ttl)=>{assert.equal(ttl,120);return {data:{signedUrl:"https://example.test/file"}};}})};
  const api=createCourseContentService({database,storage,scope});
  return {events,work:(b,user=u)=>api.work(user,c,b),file:(v=pdf)=>api.workPdf(u,c,a,s,v)};
}
test("Text submission derives actor and scope",async()=>{const x=setup();await x.work(body);assert.deepEqual(x.events[0],["4",c,scope,"submit",a,s,"Flyer",null,null]);});
for(const extra of [{response:" "},{response:"a".repeat(6001)},{userId:2},{scope},{marks:1},{action:"check"},{activityId:"bad"}]){
  test("Reject invalid work "+Object.keys(extra)[0],async()=>{const x=setup();await assert.rejects(x.work({...body,...extra}),{status:400});assert.equal(x.events.length,0);});
}
test("Review requires tutor and integer marks",async()=>{const x=setup(),b={action:"grade",submissionId:s,marks:0,feedback:"Please review"};
 await assert.rejects(x.work(b),{status:403});await assert.rejects(x.work({...b,marks:1.1},t));await x.work(b,t);assert.equal(x.events[0][8],0);});
test("Revision request excludes marks",async()=>{const x=setup(),b={action:"revise",submissionId:s,feedback:"Add colour"};await x.work(b,t);await assert.rejects(x.work({...b,marks:0},t));});
test("Review queue bounds",async()=>{const x=setup();await x.work({action:"pending",offset:0,activityId:a},t);await assert.rejects(x.work({action:"list",offset:-1}));});
test("PDF authorization before storage",async()=>{const x=setup({deny:true});await assert.rejects(x.file(),{status:403});assert.equal(x.events.length,1);});
test("PDF bounds and signature checked",async()=>{const x=setup();for(const v of [Buffer.alloc(3145729),Buffer.from("%PDF-"),Buffer.from("hi")])await assert.rejects(x.file(v));assert.equal(x.events.length,0);});
test("Public bucket rejected",async()=>{await assert.rejects(setup({publicBucket:true}).file(),{status:503});});
test("Existing work avoids reupload",async()=>{const x=setup({already:true});await x.file();assert.equal(x.events.length,1);});
test("Upload and verified retry share a key",async()=>{const x=setup(),y=setup({duplicate:true});await x.file();await y.file();assert.deepEqual(x.events,y.events);assert.equal(x.events[1],"upload");assert.equal(x.events[2][3],"submit");assert.match(x.events[2][7],/^[0-9a-f]{64}\.pdf$/);});
test("Only matching prior bytes accepted",async()=>{await assert.rejects(setup({duplicate:true}).file(Buffer.from("%PDF-1.8\n%%EOF")));});
test("Signed download omits key and rejects traversal",async()=>{const b={action:"download",submissionId:s};assert.deepEqual(await setup().work(b),{downloadUrl:"https://example.test/file"});await assert.rejects(setup({key:"../other.pdf"}).work(b));});
