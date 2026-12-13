const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const form=import("../src/lib/adminPricingForm.mjs");
const response=import("data:text/javascript;base64,"+fs.readFileSync(path.join(__dirname,"../src/lib/adminSettingsResponse.js")).toString("base64"));
const settings={currency:"CAD",pricingVersion:1,pricingEditingEnabled:false,minPrivateHourlyRateCents:0,
  maxPrivateHourlyRateCents:2500,maxPrivateStudents:1,minGroupPriceCents:0,maxGroupPriceCents:1000,
  minGroupCapacity:2,maxGroupStudents:20,maxGroupRevenueCents:10000,platformCommissionPercent:20,
  tutorRevenuePercent:80,freeTutoringEnabled:true,paidTutoringEnabled:false,tutorTransfersEnabled:false};
test("draft round-trips cents and computes payload without editable payment flags",async()=>{
  const m=await form;const draft=m.makePricingDraft(settings);
  assert.equal(draft.maxPrivateHourlyRateCents,"25.00");
  draft.maxPrivateHourlyRateCents="35.05";draft.platformCommissionPercent="15";
  const values=m.readPricingDraft(draft,settings);const body=m.pricingBody(values,settings.pricingVersion);
  assert.equal(body.maxPrivateHourlyRateCents,3505);assert.equal(body.platformCommissionPercent,15);
  assert.equal(body.expectedVersion,1);assert.equal(body.reason,"PLATFORM_CONFIGURATION");
  assert.equal(body.paidTutoringEnabled,undefined);assert.equal(body.tutorRevenuePercent,undefined);
});
test("draft rejects invalid money, percentages and impossible group capacity",async()=>{
  const m=await form;const draft=m.makePricingDraft(settings);
  for(const [key,value] of [["maxPrivateHourlyRateCents","1.001"],["maxPrivateHourlyRateCents","1e2"],
    ["platformCommissionPercent","51"],["platformCommissionPercent","15.5"],["maxGroupStudents","1"],
    ["minPrivateHourlyRateCents","26"],["maxGroupRevenueCents","1"]]){
    assert.throws(()=>m.readPricingDraft({...draft,[key]:value},settings));
  }
});
test("save verification rejects stale or altered settings",async()=>{
  const m=await form;
  const body=m.pricingBody(m.readPricingDraft(m.makePricingDraft(settings),settings),1);
  const saved={...body,pricingVersion:2,tutorRevenuePercent:80};
  assert.equal(m.verifyPricingSave({success:true,settings:saved},body).settings.pricingVersion,2);
  assert.throws(()=>m.verifyPricingSave({success:true,settings:{...saved,pricingVersion:1}},body));
  assert.throws(()=>m.verifyPricingSave({success:true,settings:{...saved,tutorRevenuePercent:81}},body));
  assert.throws(()=>m.validatePricingBody({...body,paidTutoringEnabled:true}));
});
test("settings response supports old server and new version while failing closed",async()=>{
  const m=await response;
  const legacy={...settings};delete legacy.pricingVersion;delete legacy.pricingEditingEnabled;
  const data=m.validateAdminSettingsResponse({success:true,settings:legacy});
  assert.equal(data.settings.pricingVersion,null);
  assert.equal(data.settings.pricingEditingEnabled,false);
  assert.throws(()=>m.validateAdminSettingsResponse({success:true,settings:{...legacy,pricingEditingEnabled:true}}));
  assert.throws(()=>m.validateAdminSettingsResponse({success:true,settings:{...settings,pricingEditingEnabled:true,paidTutoringEnabled:true}}));
});
test("future values and automatic tutor share can be displayed",async()=>{
  const m=await response;
  const updated={...settings,maxPrivateHourlyRateCents:5000,maxGroupPriceCents:1500,maxGroupStudents:30,
    maxGroupRevenueCents:25000,platformCommissionPercent:15,tutorRevenuePercent:85,pricingVersion:2};
  assert.deepEqual(m.validateAdminSettingsResponse({success:true,settings:updated}).settings,updated);
  assert.throws(()=>m.validateAdminSettingsResponse({success:true,settings:{...updated,tutorRevenuePercent:80}}));
});
