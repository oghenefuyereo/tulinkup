import test from "node:test";
import assert from "node:assert/strict";
import {sponsoredCampusAccess as access} from "../src/lib/sponsoredCampusAccess.mjs";

const student={institutionId:"4",institutionName:"BYU-Idaho",affiliationType:"student",institutionEnabled:true};
const alumni={...student,affiliationType:"alumni"};
const school={id:"5",name:"Partner",member:true};
test("verified nonpartner student stays verified",async()=>{
 assert.deepEqual(await access([],async()=>[student]),{kind:"waiting",campuses:[student]});
});
test("alumni partner does not hide verified student membership elsewhere",async()=>{
 assert.equal((await access([{...school,member:false}],async()=>[student,alumni])).kind,"waiting");
});
test("all current unconnected campuses are shown",async()=>{
 const second={...student,institutionId:"6",institutionName:"Niagara College"};
 assert.deepEqual((await access([],async()=>[student,second])).campuses,[student,second]);
});
test("current partner takes priority without an extra membership request",async()=>{
 assert.deepEqual(await access([school],()=>assert.fail()),{kind:"apply",schools:[school]});
});
test("only students needing verification are prompted to join",async()=>{
 for(const memberships of [[],[alumni]])assert.equal((await access([],async()=>memberships)).kind,"join");
});
test("disabled school does not send student back to verification",async()=>{
 assert.equal((await access([],async()=>[{...student,institutionEnabled:false}])).kind,"inactive");
});
test("membership failure must not prompt re-verification",async()=>{
 await assert.rejects(access([],async()=>{throw new Error("offline");}));
 await assert.rejects(access([],async()=>null));
 await assert.rejects(access(undefined,async()=>[]));
});
