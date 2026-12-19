import {test} from "node:test";
import assert from "node:assert/strict";
import {sharingControls,feedSharingFallback,resolveSharingStatus,statusFromTarget,statusSignature} from "../src/lib/postSharingPresentation.mjs";
const original={kind:"post",authorId:"99",viewerId:"99",signedIn:true};
test("author always has share but no self-repost on eligible community content",()=>{
 for(const status of [undefined,{canShare:true,canRepost:true,own:"legacy"},{canShare:true,canRepost:false,own:null}]){
  assert.deepEqual(sharingControls({...original,status}),{canShare:true,canRepost:false,own:null});
 }
 assert.equal(sharingControls({...original,authorId:undefined,isOwner:true}).canRepost,false);
});
test("another account may repost, and unavailable content stays unavailable",()=>{
 assert.deepEqual(sharingControls({...original,viewerId:"100",status:{canShare:true,canRepost:true,own:"existing"}}),{canShare:true,canRepost:true,own:"existing"});
 assert.deepEqual(sharingControls({...original,status:null}),{canShare:false,canRepost:false,own:null});
 assert.equal(sharingControls({...original,kind:"certificate",status:{canShare:true,canRepost:true}}).canRepost,true);
});
test("both original and repost can preload active state from feed, not display name",()=>{
 const target={kind:"post",id:"1",canShare:true,canRepost:true};
 const feed=feedSharingFallback([{id:"mine",own:true,target},{id:"other",own:false,target}]);
 assert.equal(feed["post:1"].own,"mine");
 const other=feedSharingFallback([{id:"other",own:false,viewerRepostId:"mine",target}]);
 assert.equal(other["post:1"].own,"mine");
 assert.equal(resolveSharingStatus(undefined,feed["post:1"]).own,"mine");
 assert.equal(resolveSharingStatus({own:null},feed["post:1"]).own,null);
 assert.equal(resolveSharingStatus(null,feed["post:1"]),null);
});
test("target responses normalize and changed own state invalidates previous local snapshot",()=>{
 const a=statusFromTarget({target:{canShare:true,canRepost:true},own:"mine",count:1});
 const b=statusFromTarget({target:{canShare:true,canRepost:true},own:null,count:0});
 assert.notEqual(statusSignature(a),statusSignature(b));
 assert.equal(a.own,"mine");assert.equal(b.own,null);
});
