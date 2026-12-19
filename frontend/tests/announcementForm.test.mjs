import {test} from "node:test";
import assert from "node:assert/strict";
import {buildAnnouncementBody,normalizeAnnouncementBody,announcementUrl} from "../src/lib/announcementForm.mjs";

const draft={id:"8327a98d-4cce-44b6-94d9-5c031cb6011b",title:"Introducing TuLinkUp Courses — Learn for Free",body:"We're excited to introduce TuLinkUp Courses, a new way to learn, develop practical skills and achieve your educational goals.\n\nExplore free self-paced courses, participate in instructor-led classes, complete quizzes and assignments, track your learning progress and earn certificates upon meeting course completion requirements.\n\nAre you a tutor? Create and publish your own courses, share your expertise and help learners succeed.\n\nStart your learning journey today!\n\nLearn. Practice. Build. Connect. Grow.",audience:"everyone",image_url:"",action_url:"/courses",action_label:"",starts_at:"2026-12-18T18:00",ends_at:"",published:true,pinned:true,notify:true};
test("actual course notice with a blank label saves using the preview default",()=>{
 const body=buildAnnouncementBody(draft);
 assert.equal(body.action,"create");
 assert.equal(body.action_label,"Learn more");
 assert.equal(body.action_url,"/courses");
 assert.equal(body.image_url,null);
 assert.equal(body.ends_at,null);
 assert.equal(body.starts_at,new Date(draft.starts_at).toISOString());
 assert.equal(body.body,draft.body);
 assert.equal(body.notify,true);
 assert.deepEqual(normalizeAnnouncementBody(body),body);
});
test("custom label is preserved, an absent action remains optional, update retains revision",()=>{
 assert.equal(buildAnnouncementBody({...draft,action_label:"Explore courses"}).action_label,"Explore courses");
 const noLink=buildAnnouncementBody({...draft,action_url:""});
 assert.equal(noLink.action_url,null);assert.equal(noLink.action_label,null);
 const updated=buildAnnouncementBody({...draft,version:4});
 assert.equal(updated.action,"update");assert.equal(updated.version,4);
});
test("invalid optional links, image URL and date produce actionable errors",()=>{
 for(const [change,expected] of [[{action_url:"",action_label:"Click"},/destination/],[{action_url:"//bad.test"},/Destination/],[{image_url:"file:///private"},/Image URL/],[{starts_at:""},/publication date/],[{ends_at:"2026-12-18T17:00"},/Expiration/],[{title:" "},/Title/],[{body:" "},/Message/]]){
  assert.throws(()=>buildAnnouncementBody({...draft,...change}),expected);
 }
 assert.equal(announcementUrl("javascript:alert(1)"),null);
});
