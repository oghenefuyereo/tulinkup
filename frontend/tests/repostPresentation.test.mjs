import test from "node:test";
import assert from "node:assert/strict";
import {postFromTarget,mergeFeedRows} from "../src/lib/repostPresentation.mjs";
const time=n=>new Date(2026,0,n).toISOString();
const video={videoId:"original-video",durationSeconds:18,width:1280,height:720};
test("video repost references original post and media, not repost ID",()=>{
 const target={kind:"post",id:"9223372036854775807",content:"A day of software engineering",createdAt:time(1),authorId:"5",author:"Original author",postType:"video",visibility:"community",video};
 const post=postFromTarget(target);
 assert.equal(post.postId,target.id);assert.equal(post.authorId,"5");assert.equal(post.authorName,target.author);assert.equal(post.content,target.content);assert.equal(post.isOwner,false);assert.equal(post.video,video);
 assert.equal(postFromTarget({...target,video:null}),null);
});
test("post renderer preserves question status and resource links",()=>{
 const target={kind:"post",id:"1",content:"Question",createdAt:time(1),authorId:"2",visibility:"community",postType:"question",questionStatus:"resolved",acceptedAnswerId:"9",subject:"Math",resourceUrl:"https://example.com"};
 assert.equal(postFromTarget(target).acceptedAnswerId,"9");
 assert.equal(postFromTarget(target).questionStatus,"resolved");
 assert.equal(postFromTarget(target).resourceUrl,target.resourceUrl);
 assert.equal(postFromTarget({kind:"job",id:"1"}),null);
 assert.equal(postFromTarget({...target,content:undefined}),null);
});
test("mix original and repost timestamps, not original publish date",()=>{
 const posts=[{postId:"1",createdAt:time(4)},{postId:"2",createdAt:time(2)}];
 const reposts=[{id:"a",createdAt:time(5),target:{id:"2",createdAt:time(1)}},{id:"b",createdAt:time(3)}];
 assert.deepEqual(mergeFeedRows(posts,reposts,false,false).map(x=>x.key),["repost:a","post:1","repost:b","post:2"]);
 assert.deepEqual(mergeFeedRows(posts,reposts,false,true).map(x=>x.key),["repost:a","post:1","repost:b"]);
});
