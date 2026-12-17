import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {studentCampusNav,hasCurrentCampus} from "../src/lib/studentCampusNav.mjs";
const src=file=>readFileSync(new URL("../src/"+file,import.meta.url),"utf8");
test("Campus navigation orders both programs together",()=>{
 assert.deepEqual(studentCampusNav(true,true).map(x=>x[1]),["My campuses","Volunteer tutoring","Sponsored tutoring","Campus sessions"]);
});
test("Sponsored access is independent of volunteering",()=>{
 assert.deepEqual(studentCampusNav(true,false).map(x=>x[2]),["/dashboard/student/campuses","/dashboard/student/sponsored"]);
});
test("Campus switch hides both links",()=>assert.deepEqual(studentCampusNav(false,true),[]));
test("No current campus prompts verification",()=>{
 for(const list of [[],[{affiliationType:"alumni",institutionEnabled:true}],[{affiliationType:"student",institutionEnabled:false}]])assert.equal(hasCurrentCampus(list),false);
});
test("A verified current student sees a shortcut without a legacy sponsorship flag",()=>{
 assert.equal(hasCurrentCampus([{affiliationType:"alumni",institutionEnabled:true},{affiliationType:"student",institutionEnabled:true,peerTutoringPartner:false}]),true);
});
test("Student sidebar and mobile navigation share menu",()=>{
 const shell=src("components/DashboardShell.js");
 assert.match(shell,/campusItems = role === "student"/);
 assert.match(shell,/\.\.\.campusItems,/);
 assert.match(shell,/campusItems\.map/);
});
test("Both student entry points lead to the protected application view",()=>{
 const path=studentCampusNav(true,true).find(x=>x[1]==="Sponsored tutoring")[2];
 assert.ok(src("components/campus/CampusMembership.js").includes('href="'+path+'"'));
 const page=src("app"+path+"/page.js");
 assert.match(page,/<StudentCampusDashboardShell>\s*<SponsoredTutoring \/>/);
 assert.match(page,/NEXT_PUBLIC_CAMPUS_MEMBERSHIP_ENABLED/);
});
