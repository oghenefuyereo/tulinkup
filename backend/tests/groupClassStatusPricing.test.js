// Exercise the actual status controller with a disposable in-memory transaction double.
// PostgreSQL parsing is verified separately using PREPARE on the reviewed statement.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const pricing = require("../src/utils/pricing");

const source = fs.readFileSync(path.resolve(__dirname, "../src/controllers/groupClassController.js"), "utf8");
const rules = {...pricing.PRICING, MAX_GROUP_PRICE_CENTS:2000, MAX_GROUP_REVENUE_CENTS:15000, PLATFORM_COMMISSION_PERCENT:35, TUTOR_REVENUE_PERCENT:65};

function harness({row={}, conflict=false, role="tutor", missing=false, failWrite=false, payment=false}={}) {
  const group={id:"8",tutor_id:"4",status:"draft",scheduled_at:new Date(Date.now()+86400000).toISOString(),
    duration_minutes:60,price_cents:0,minimum_students:1,maximum_students:20,currency:"CAD",platform_commission_percent:20,...row};
  const calls={writes:0,commits:0,rollbacks:0,aborts:0,eligibility:0,emails:0,locks:0};
  let statement, parameters;
  const client={async query(sql,args) {
    if (/SELECT \*\s+FROM public\.group_classes/.test(sql)) {
      assert.match(sql,/WHERE id = \$1 AND tutor_id = \$2/);
      assert.match(sql,/FOR UPDATE/);
      assert.deepEqual(Array.from(args),["8","4"]);
      return {rows:missing?[]:[group]};
    }
    if (/SELECT id\s+FROM public\.group_class_enrollments/.test(sql)) return {rows:payment?[{id:1}]:[]};
    if (/UPDATE public\.group_class_enrollments/.test(sql)) return {rows:[]};
    if (/UPDATE public\.group_classes/.test(sql)) {
      calls.writes++; statement=sql; parameters=Array.from(args);
      // Regression: one explicit varchar type for every occurrence of $1.
      assert.match(sql,/SET status = \$1::varchar,/);
      assert.match(sql,/CASE WHEN \$1::varchar = 'published'::varchar THEN \$3::smallint ELSE platform_commission_percent END/);
      if(failWrite) throw new Error("synthetic database failure");
      return {command:"UPDATE",rowCount:1,rows:[{...group,status:args[0],
        platform_commission_percent:args[0]==="published"?args[2]:group.platform_commission_percent}]};
    }
    throw new Error("Unexpected query "+sql);
  }};
  const noop=async()=>{};
  const imports={
    "../config/db":{},
    "../services/bookingEmailQueueService":{enqueueGroupEnrollmentEmail:noop,enqueueGroupCancellationEmail:async()=>{calls.emails++;}},
    "../services/tutorEligibilityService":{validateTutorId:id=>{assert.match(String(id),/^\d+$/);},lockEligibleTutor:async()=>{calls.eligibility++;}},
    "../services/bookingTransactionService":{beginBookingTransaction:async()=>client,lockActiveBookingUser:noop,
      commitBookingTransaction:async()=>{calls.commits++;},rollbackBookingTransaction:async()=>{calls.rollbacks++;},
      abortBookingTransaction:async()=>{calls.aborts++;},releaseBookingTransaction:()=>{}},
    "../utils/schedulingConflict":{lockTutorSchedule:async()=>{calls.locks++;},hasGroupClassConflict:async()=>conflict,hasBookingConflict:async()=>false},
    "../utils/pricing":{...pricing,getPricingConfig:async(db,opts)=>{assert.equal(db,client);assert.equal(opts.lock,true);return rules;}}
  };
  const mod={exports:{}};
  vm.runInNewContext(source,{module:mod,exports:mod.exports,require:name=>{assert.ok(Object.hasOwn(imports,name),name);return imports[name];},
    console:{error:()=>{}},Date},{filename:"groupClassController.js"});
  const res={statusCode:200,body:null,set(){return this;},status(code){this.statusCode=code;return this;},json(body){this.body=body;return this;}};
  return {calls,res,get statement(){return statement;},get parameters(){return parameters;},
    async run(status){await mod.exports.updateGroupClassStatus({user:{role,userId:"4"},params:{id:"8"},body:{status}},res);return res;}};
}

test("publishing a free draft uses typed status and snapshots the current 35% rate",async()=>{
  const h=harness(); await h.run("published");
  assert.equal(h.res.statusCode,200);assert.equal(h.res.body.success,true);
  assert.deepEqual(h.parameters,["published","8",35]);assert.equal(h.calls.commits,1);
  assert.equal(h.res.body.groupClass.price_cents,0);assert.equal(h.res.body.groupClass.platform_commission_percent,35);
});
test("publishing a paid draft is allowed with payments disabled; price and seats remain intact",async()=>{
  const h=harness({row:{price_cents:2000,maximum_students:7}});
  await h.run("published");assert.equal(h.res.statusCode,200);
  assert.equal(h.res.body.groupClass.price_cents,2000);assert.equal(h.res.body.groupClass.maximum_students,7);
  assert.equal(h.res.body.groupClass.platform_commission_percent,35);
});
test("cancellation preserves the original published commission and notifies participants",async()=>{
  const h=harness({row:{status:"published",price_cents:1000,maximum_students:10,platform_commission_percent:20}});
  await h.run("cancelled");assert.equal(h.res.statusCode,200);
  assert.deepEqual(h.parameters,["cancelled","8",null]);assert.equal(h.res.body.groupClass.platform_commission_percent,20);
  assert.equal(h.calls.emails,1);assert.equal(h.calls.commits,1);
});
test("invalid capacity and scheduling conflict stop before the status mutation",async()=>{
  const bad=harness({row:{price_cents:2000,maximum_students:20}});await bad.run("published");
  assert.equal(bad.res.statusCode,400);assert.equal(bad.calls.writes,0);assert.equal(bad.calls.rollbacks,1);
  const overlap=harness({conflict:true});await overlap.run("published");
  assert.equal(overlap.res.statusCode,409);assert.equal(overlap.calls.writes,0);assert.equal(overlap.calls.rollbacks,1);
});
test("non-tutors, missing owned classes and already published classes cannot publish",async()=>{
  for(const [opts,code] of [[{role:"student"},403],[{missing:true},404],[{row:{status:"published"}},409]]){
    const h=harness(opts);await h.run("published");assert.equal(h.res.statusCode,code);assert.equal(h.calls.writes,0);assert.equal(h.calls.commits,0);
  }
});
test("payment review remains mandatory when cancelling a paid enrollment",async()=>{
  const h=harness({row:{status:"published"},payment:true});await h.run("cancelled");
  assert.equal(h.res.statusCode,409);assert.equal(h.calls.writes,0);assert.equal(h.calls.commits,0);
});
test("database write failure aborts the transaction instead of reporting success",async()=>{
  const h=harness({failWrite:true});await h.run("published");
  assert.equal(h.res.statusCode,500);assert.equal(h.calls.aborts,1);assert.equal(h.calls.commits,0);
});
