import {test} from "node:test";
import assert from "node:assert/strict";
import {tutoringHistory,groupHistory,courseHistory,mergeCourseHistory,historyDate} from "../src/lib/learningHistory.mjs";

const id="8327a98d-4cce-44b6-94d9-5c031cb6011b";
const booking={id:"12",studentId:"7",subject:"Design",tutorName:"Tutor",date:"2026-12-18",startTime:"09:00:00",duration:60,status:"completed",studentNote:"private",studentName:"Student"};
test("tutoring history is account-scoped, newest first, and excludes private notes and payment fields",()=>{
 const rows=tutoringHistory([{...booking,id:"13",date:"2026-12-17",status:"cancelled"},booking],"7");
 assert.deepEqual(rows.map(r=>[r.id,r.completed,r.status]),[["12",true,"Completed"],["13",false,"Cancelled"]]);
 assert.equal(rows[0].studentNote,undefined);
 assert.equal(rows[0].studentName,undefined);
 assert.throws(()=>tutoringHistory([{...booking,studentId:"8"}],"7"));
 assert.throws(()=>tutoringHistory(null,"7"));
});
test("only completed one-on-one sessions count as completed",()=>{
 for(const status of ["accepted","pending","declined","cancelled"]) assert.equal(tutoringHistory([{...booking,status}],"7")[0].completed,false);
});
test("group class ending alone does not certify attendance",()=>{
 const item={id:1,enrollment_id:2,title:"Design",tutor_name:"Tutor",scheduled_at:"2026-12-18T10:00:00Z",duration_minutes:60,status:"completed",enrollment_status:"confirmed"};
 assert.equal(groupHistory([item])[0].status,"Class ended · attendance unconfirmed");
 assert.equal(groupHistory([item])[0].completed,false);
 assert.equal(groupHistory([{...item,enrollment_status:"attended"}])[0].completed,true);
 assert.equal(groupHistory([{...item,enrollment_status:"absent"}])[0].status,"Missed");
 assert.equal(groupHistory([{...item,status:"cancelled",enrollment_status:"attended"}])[0].completed,false);
});
test("course history excludes non-enrolments and owner previews, uses certificate eligibility, and identifies live bootcamps",()=>{
 const c={courseId:id,title:"Design",format:"live",enrolled:true,isOwner:false,progress:{done:2,total:2,percent:100,awarded:false}};
 const [row]=courseHistory([c,{...c,enrolled:false},{...c,isOwner:true}]);
 assert.equal(courseHistory([c,{...c,enrolled:false},{...c,isOwner:true}]).length,1);
 assert.equal(row.format,"live");
 assert.equal(row.completed,false);
 assert.equal(row.status,"Lessons complete · requirements pending");
 assert.equal(courseHistory([{...c,progress:{...c.progress,awarded:true}}])[0].completed,true);
 assert.equal(courseHistory([{...c,progress:{percent:111}}])[0].progress,null);
 assert.equal(courseHistory([{...c,courseId:"../../admin"}]).length,0);
 for(const format of ["self_paced","hybrid"]) assert.equal(courseHistory([{...c,format}])[0].format,format);
});
test("pagination merges duplicate course IDs without duplicate history",()=>{
 assert.deepEqual(mergeCourseHistory([{id:"one",status:"Enrolled"}],[{id:"one",status:"In progress"},{id:"two"}]),[{id:"one",status:"In progress"},{id:"two"}]);
});
test("booking calendar dates and times do not shift on timezone conversion",()=>{
 const value=historyDate({date:"2026-12-18T00:00:00Z",time:"09:00:00"},true);
 assert.match(value,/18/);
 assert.match(value,/09:00/);
 assert.equal(historyDate({date:"invalid"},true),"");
 assert.equal(historyDate({date:"invalid"}),"");
});
