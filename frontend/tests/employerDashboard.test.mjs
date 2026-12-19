import test from "node:test";
import assert from "node:assert/strict";
import {sections,canOpen,startSection,filters,homes} from "../src/lib/employerDashboard.mjs";

test("All employer sections have distinct navigation keys",()=>{
 assert.equal(new Set(sections.map(([id])=>id)).size,14);
 for(const [id] of sections)assert.ok(canOpen("approved",id));
});
for(const state of ["new","pending","declined"])test("Draft and official support access before approval · "+state,()=>{
 for(const key of ["overview","company","post","jobs","security","settings","messages"])assert.ok(canOpen(state,key));
 for(const key of ["applicants","team","interviews","analytics","partnerships","notifications","pipeline"]){
  assert.equal(canOpen(state,key),false);
  assert.equal(startSection({state,home:"messages"},"#"+key),"overview");
 }
});
test("Approved users can set landing page and follow deep links",()=>{
 for(const home of homes)assert.equal(startSection({state:"approved",home},""),home);
 assert.equal(startSection({state:"approved",home:"jobs"},"#team"),"team");
});
test("Suspension and arbitrary destinations do not unlock sections",()=>{
 for(const [id] of sections)assert.equal(canOpen("suspended",id),false);
 for(const k of ["constructor","__proto__","https://example.org","unknown"])assert.equal(startSection({state:"approved"},"#"+k),"overview");
});
test("Default recruitment tabs",()=>{
 assert.equal(filters.pipeline[0],"submitted");
 assert.equal(filters.interviews[0],"upcoming");
 assert.equal(filters.messages[0],"all");
});
