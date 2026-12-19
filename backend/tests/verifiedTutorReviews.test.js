"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {parse,publicReviews,reviewStats,statsFor,runReview,queueReviewReminders}=require("../src/services/verifiedTutorReviews");
const session={sessionType:"one_on_one",sessionId:"42"};
test("review request validation rejects unverified legacy submission and malformed values",()=>{
 for(const body of [{tutorId:"2",rating:5,comment:"Good"}, {...session,action:"save",rating:"5",comment:"Good"},{...session,action:"save",rating:0,comment:"Good"},{...session,action:"save",rating:5,comment:42},{...session,action:"save",rating:5,comment:"x".repeat(801)},{...session,sessionId:"9223372036854775808",action:"inspect"},{...session,sessionType:"meeting",action:"inspect"},{action:"admin_list",offset:-1,filter:"all"}])assert.throws(()=>parse(body),{statusCode:400});
 assert.deepEqual(parse({...session,action:"save",rating:5,comment:" Excellent ",tutorId:"999"}),{action:"save",data:{...session,rating:5,comment:"Excellent"}});
});
test("student authorization, session references and scope are server controlled",async()=>{
 const mock={query:async(sql,params)=>{assert.match(sql,/verified_review_action/);assert.equal(params[0],"1");assert.equal(params[2],"save");assert.deepEqual(JSON.parse(params[3]),{...session,rating:4,comment:"Good"});return {rows:[{result:{eligible:true,review:{rating:4}}}]};}};
 await assert.rejects(()=>runReview(mock,{userId:"1",role:"tutor"},{...session,action:"save",rating:4,comment:"Good"}),{statusCode:403});
 assert.equal((await runReview(mock,{userId:"1",role:"student"},{...session,action:"save",rating:4,comment:"Good"})).review.rating,4);
});
test("admin actions verify existing permission in the admin transaction",async()=>{
 const actor={userId:"9",role:"admin"},client={query:async()=>({rows:[{result:{reviews:[]}}]})};
 let verified=false;
 const result=await runReview({},actor,{action:"admin_list",offset:0,filter:"reported"},{transaction:async(id,fn)=>{assert.equal(id,"9");return fn(client);},verify:async(c,a,permission)=>{assert.equal(c,client);assert.equal(a,actor);assert.equal(permission,"reviews.delete");verified=true;}});
 assert.equal(verified,true);assert.deepEqual(result,{reviews:[],more:false});
});
test("public review pagination and aggregate mapping",async()=>{
 const list=await publicReviews({query:async()=>({rows:[{result:{reviews:Array.from({length:21},(_,id)=>({id}))}}]})},"2",0);
 assert.equal(list.reviews.length,20);assert.equal(list.more,true);
 const stats=await reviewStats({query:async(sql,params)=>{assert.match(sql,/verified_review_stats/);assert.deepEqual(params[1],["2","3"]);return {rows:[{tutor_id:"2",rating:"4.5",review_count:"2"}]};}},["2","3"]);
 assert.deepEqual(statsFor(stats,2),{rating:4.5,reviewCount:2});assert.deepEqual(statsFor(stats,3),{rating:null,reviewCount:0});
});
test("reminders call scope-bound RPC",async()=>{await queueReviewReminders({query:async(sql,params)=>{assert.match(sql,/verified_review_due_reminders/);assert.equal(params.length,1);}});});

test("optional comment supports omitted, empty, whitespace and explicit clear without weakening rating validation",()=>{
 const base={...session,action:"save",rating:4};
 assert.deepEqual(parse(base),{action:"save",data:{...session,rating:4}});
 for(const comment of ["","  \n  ",null])assert.deepEqual(parse({...base,comment}),{action:"save",data:{...session,rating:4,comment:""}});
 for(const comment of [false,{},[],"x".repeat(801)])assert.throws(()=>parse({...base,comment}),{statusCode:400});
 for(const rating of [undefined,0,6,3.5,"4"])assert.throws(()=>parse({...base,rating}),{statusCode:400});
 assert.throws(()=>parse({action:"report",reviewId:"00000000-0000-0000-0000-000000000001",text:""}),{statusCode:400});
});
