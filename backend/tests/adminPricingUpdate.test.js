"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const policy = require("../src/services/adminPricingPolicy");
const { createPricingUpdater, updateAdminPricing } = require("../src/services/adminPricingUpdateService");

const actor = { userId: "7", role: "admin", adminAccess: { tier: "super_admin" } };
const original = {
  id: 1, currency: "CAD", pricing_version: 1, pricing_editing_ready: true, max_private_students: 1, min_group_capacity: 2,
  min_private_hourly_rate_cents: 0, max_private_hourly_rate_cents: 2500,
  min_group_price_cents: 0, max_group_price_cents: 1000, max_group_students: 20,
  max_group_revenue_cents: 10000, platform_commission_percent: "20.00", tutor_revenue_percent: "80.00",
  paid_tutoring_enabled: false, tutor_transfers_enabled: false, free_tutoring_enabled: true,
};
const body = {
  expectedVersion: 1, reason: "PLATFORM_CONFIGURATION",
  minPrivateHourlyRateCents: 0, maxPrivateHourlyRateCents: 5000,
  minGroupPriceCents: 0, maxGroupPriceCents: 1500, maxGroupStudents: 25,
  maxGroupRevenueCents: 20000, platformCommissionPercent: 15,
};

function fixture({ current = original, rejectActor = false, rejectProof = false, rejectAudit = false, corrupt = false } = {}) {
  const calls = [];
  let stored = { ...current };
  let committedAudit;
  const client = { async query(sql, params) {
    if (sql.startsWith("SELECT")) { calls.push("lock"); return { rows: [{ ...stored }] }; }
    if (sql.startsWith("UPDATE")) {
      calls.push("update");
      assert.equal(params[8], stored.pricing_version);
      const changed = Object.fromEntries(policy.KEYS.map((key,i) => [policy.FIELDS[key],params[i]]));
      stored = { ...stored, ...changed, tutor_revenue_percent: 100 - params[6], updated_by: params[7], pricing_version: stored.pricing_version+1 };
      if (corrupt) stored.paid_tutoring_enabled = true;
      return { command:"UPDATE", rowCount:1, rows:[{...stored}] };
    }
    throw new Error("Unexpected query");
  }};
  const update = createPricingUpdater({
    async withAdminTransaction(id, work) {
      calls.push("begin"); const before = { ...stored };
      try { const result = await work(client, id); calls.push("commit"); return result; }
      catch(error) { stored=before; committedAudit=undefined; calls.push("rollback"); throw error; }
    },
    async verifyAdminActor(c,a,permission) {
      assert.equal(c,client); assert.equal(a,actor); assert.equal(permission,"super_admin"); calls.push("authorize");
      if (rejectActor) throw Object.assign(new Error("Revoked"),{statusCode:403});
    },
    async consumeStepUp(c,a,proof,action,target,payload) {
      assert.equal(c,client); assert.equal(a,actor); assert.equal(action,policy.ACTION); assert.equal(target,"1");
      assert.deepEqual(payload,body); calls.push("step-up");
      if (rejectProof || proof !== "test-proof") throw Object.assign(new Error("Proof required"),{statusCode:403});
    },
    async recordAdminAudit(c,audit) {
      assert.equal(c,client); calls.push("audit");
      if (rejectAudit) throw new Error("Audit unavailable");
      committedAudit=audit;
    },
  });
  return { update,calls,get row(){return stored},get audit(){return committedAudit} };
}

test("pricing endpoint is fail-closed by default", async () => {
  assert.equal(policy.EDITING_ENABLED,false);
  await assert.rejects(updateAdminPricing(actor,body,"test-proof"),{statusCode:503});
});

test("validate exact integer fields, reject unsupported controls and invalid ranges", () => {
  assert.deepEqual(policy.validatePricingBody(body),body);
  const bad = [
    { ...body, paidTutoringEnabled:true }, { ...body, tutorRevenuePercent:85 }, { ...body, id:1 },
    { ...body, expectedVersion:0 }, { ...body, platformCommissionPercent:51 },
    { ...body, platformCommissionPercent:15.5 }, { ...body, maxPrivateHourlyRateCents:"5000" },
    { ...body, maxGroupStudents:51 }, { ...body, minPrivateHourlyRateCents:6000 },
    { ...body, reason:"OTHER_ADMINISTRATIVE_REASON" }, { ...body, maxGroupRevenueCents:-1 },
  ];
  for (const input of bad) assert.throws(()=>policy.validatePricingBody(input),{statusCode:400});
  assert.throws(()=>policy.checkCapacity({...body,maxGroupRevenueCents:1000},2),{statusCode:400});
});

test("other account roles and delegated administrators cannot mutate settings", async () => {
  const f=fixture();
  for (const a of [{...actor,role:"student"},{...actor,role:"tutor"},{...actor,adminAccess:{tier:"admin"}}]) {
    await assert.rejects(f.update(a,body,"test-proof"),{statusCode:403});
  }
  assert.deepEqual(f.calls,[]);
});

test("transactional authorization rejects revoked permission",async()=>{
  const f=fixture({rejectActor:true});
  await assert.rejects(f.update(actor,body,"test-proof"),{statusCode:403});
  assert.deepEqual(f.calls,["begin","authorize","rollback"]);
});

test("stale pricing version is rejected before step-up or mutation",async()=>{
  const f=fixture({current:{...original,pricing_version:2}});
  await assert.rejects(f.update(actor,body,"test-proof"),{statusCode:409});
  assert.deepEqual(f.calls,["begin","authorize","lock","rollback"]);
});

test("disabled paid mode and transfer flags cannot be changed by pricing API",async()=>{
  for(const flag of ["paid_tutoring_enabled","tutor_transfers_enabled"]){
    const f=fixture({current:{...original,[flag]:true}});
    await assert.rejects(f.update(actor,body,"test-proof"),{statusCode:503});
    assert.ok(!f.calls.includes("update"));
  }
});

test("missing database readiness marker rejects writes before proof consumption",async()=>{
  const f=fixture({current:{...original,pricing_editing_ready:false}});
  await assert.rejects(f.update(actor,body,"test-proof"),{statusCode:503});
  assert.deepEqual(f.calls,["begin","authorize","lock","rollback"]);
});
test("missing proof prevents update",async()=>{
  const f=fixture({rejectProof:true});
  await assert.rejects(f.update(actor,body,null),{statusCode:403});
  assert.deepEqual(f.calls,["begin","authorize","lock","step-up","rollback"]);
});

test("valid pricing update records complementary share and before/after audit",async()=>{
  const f=fixture(); const result=await f.update(actor,body,"test-proof");
  assert.equal(result.pricingVersion,2);
  assert.equal(result.platformCommissionPercent,15);
  assert.equal(result.tutorRevenuePercent,85);
  assert.equal(f.row.paid_tutoring_enabled,false);
  assert.equal(f.row.tutor_transfers_enabled,false);
  assert.equal(f.audit.previousValues.platform_commission_percent,20);
  assert.equal(f.audit.newValues.platform_commission_percent,15);
  assert.equal(f.audit.newValues.tutor_revenue_percent,85);
  assert.deepEqual(f.calls,["begin","authorize","lock","step-up","update","audit","commit"]);
});

test("audit failure and unexpected database response roll back mutation",async()=>{
  for(const options of [{rejectAudit:true},{corrupt:true}]){
    const f=fixture(options);
    await assert.rejects(f.update(actor,body,"test-proof"));
    assert.deepEqual(f.row,original);
    assert.equal(f.audit,undefined);
    assert.equal(f.calls.at(-1),"rollback");
  }
});
