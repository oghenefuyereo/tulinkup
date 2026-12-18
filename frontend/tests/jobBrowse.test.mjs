import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {initialSearch,currentView,updateView,previewFields} from "../src/lib/jobBrowse.mjs";
import {jobPath} from "../src/lib/jobLinks.mjs";

const job={
 id:"665a46d2-6929-4f47-85b0-9cea02af43b0",
 info:{title:"Junior Front-End Developer",type:"Full-time",arrangement:"Remote",location:"Canada",pay:"25 CAD",description:"Long description"},
 company:{about:"Full company profile"},deadline:"2027-01-30T20:28:00-05:00"
};
test("Inovenatic preview includes only listing facts and an unambiguous deadline",()=>{
 assert.equal(jobPath(job.id),"/jobs/665a46d2-6929-4f47-85b0-9cea02af43b0");
 assert.deepEqual(previewFields(job),{
  title:"Junior Front-End Developer",summary:"Full-time · Remote · Canada",pay:"25 CAD",closes:"Sun, 31 Jan 2027 01:28:00 GMT"
 });
});
test("Missing details create no stray separators or misleading deadlines",()=>{
 const x={info:{title:"Workshop",type:"Campus event",location:"Welland"}};
 assert.equal(previewFields(x).summary,"Campus event · Welland");
 for(const deadline of [null,"","invalid"])assert.equal(previewFields({...x,deadline}).closes,null);
});
test("Separate tabs retain filters and page, clearing resets only the selected tab",()=>{
 const filters={...initialSearch,query:"React",location:"Canada",arrangement:"Remote",days:"7",sort:"deadline"};
 let views=updateView({},{tab:"all",filters});
 views=updateView(views,{tab:"all",page:3});
 for(const tab of ["campus","saved","placements","matches"]){
  assert.deepEqual(currentView(views,tab),{filters:initialSearch,page:0});
  views=updateView(views,{tab,page:1});
 }
 assert.deepEqual(currentView(views,"all"),{filters,page:3});
 const cleared=updateView(views,{tab:"all",filters:initialSearch});
 assert.deepEqual(currentView(cleared,"all"),{filters:initialSearch,page:0});
 assert.equal(currentView(cleared,"matches").page,1);
 assert.equal(currentView(views,"all").page,3);
});
test("Preview uses one job link, independent save control and no inline details",()=>{
 const src=readFileSync(new URL("../src/components/Recruitment.js",import.meta.url),"utf8");
 const part=src.split("function JobPreview(")[1].split("export function Jobs(")[0];
 assert.equal(part.match(/<Link\s/g)?.length,1);
 assert.match(part,/href=\{jobPath\(x.id\)\}/);
 const link=part.split("</Link>")[0];
 for(const field of ["title","summary","pay","closes"])assert.ok(link.includes("preview."+field));
 assert.doesNotMatch(link,/<button|<Action|onClick/);
 assert.match(part.split("</Link>")[1],/op:"save"/);
 assert.doesNotMatch(part,/description|\.about|<ApplicationPanel|<Report|<ShareJob/);
});
