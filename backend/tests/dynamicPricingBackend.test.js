"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {PRICING,getPricingConfig,getAgreementPricing,validatePrivatePricing,validateGroupPricing,calculateRevenueSplit}=require("../src/utils/pricing");
const {normalizePlatformSettings}=require("../src/services/platformSettingsService");
const {publicPricing}=require("../src/controllers/publicPricingController");
const {validatePaymentAmount}=require("../src/utils/paymentPricing");
const {hasValidPrivatePayment,hasValidGroupPricing,hasValidGroupPayment}=require("../src/utils/sessionPaymentEligibility");
const {verifyWebhookFinancialSnapshot}=require("../src/services/paymentWebhookFinancialService");
const current={
  id:1, currency:"CAD", pricing_version:4, min_private_hourly_rate_cents:1000,max_private_hourly_rate_cents:5000,max_private_students:1,
  min_group_price_cents:500,max_group_price_cents:1500,min_group_capacity:2,max_group_students:40,max_group_revenue_cents:30000,
  platform_commission_percent:"15.00",tutor_revenue_percent:"85.00",free_tutoring_enabled:true,paid_tutoring_enabled:false,tutor_transfers_enabled:false,
  updated_by:"999",created_at:"2026-12-13",updated_at:"2026-12-13"
};
test("current pricing rules come from the database and mutation reads may lock",async()=>{
  let locked=false;
  const pricing=await getPricingConfig({async query(sql,params){locked=sql.includes("FOR SHARE");assert.deepEqual(params,[1]);return {rows:[current]};}},{lock:true});
  assert.ok(locked);assert.equal(pricing.PRICING_VERSION,4);assert.equal(pricing.PLATFORM_COMMISSION_PERCENT,15);
  assert.equal(pricing.MAX_PRIVATE_HOURLY_RATE_CENTS,5000);assert.equal(pricing.PAID_TUTORING_ENABLED,false);
  assert.equal(PRICING.PLATFORM_COMMISSION_PERCENT,20);
});
test("paid minimum never removes the zero-price option",async()=>{
  const pricing=await getPricingConfig({async query(){return {rows:[current]};}});
  assert.equal(validatePrivatePricing(0,pricing),true);
  assert.throws(()=>validatePrivatePricing(999,pricing));
  assert.equal(validatePrivatePricing(5000,pricing),true);assert.throws(()=>validatePrivatePricing(5001,pricing));
  assert.equal(validateGroupPricing(0,1,40,pricing),true);
  assert.equal(validateGroupPricing(1500,1,20,pricing),true);
  assert.throws(()=>validateGroupPricing(1500,1,21,pricing));
  assert.throws(()=>validateGroupPricing(499,1,2,pricing));
});
test("public read exposes pricing rules, not admin metadata or payout controls",()=>{
  const pricing=publicPricing(normalizePlatformSettings(current));
  assert.equal(pricing.platformCommissionPercent,15);assert.equal(pricing.tutorRevenuePercent,85);
  assert.equal(pricing.updatedBy,undefined);assert.equal(pricing.updatedAt,undefined);
  assert.equal(pricing.tutorTransfersEnabled,undefined);
  assert.throws(()=>normalizePlatformSettings({...current,platform_commission_percent:"15.5",tutor_revenue_percent:"84.5"}));
});
test("historical agreements keep their rate when current commission changes",()=>{
  const old=getAgreementPricing(20);const newer=getAgreementPricing(15);
  assert.equal(calculateRevenueSplit(2500,old).platformCommissionCents,500);
  assert.equal(calculateRevenueSplit(2500,newer).platformCommissionCents,375);
  assert.equal(getAgreementPricing(undefined),PRICING);
  assert.throws(()=>getAgreementPricing(null));assert.throws(()=>getAgreementPricing(51));
});
test("private and group classroom eligibility checks agreed amounts and rates",()=>{
  const booking={hourly_rate_cents:5000,total_price_cents:5000,platform_commission_percent:15,
    platform_commission_cents:750,tutor_earnings_cents:4250,duration_minutes:60,currency:"CAD",payment_status:"paid"};
  assert.equal(hasValidPrivatePayment(booking),true);
  assert.equal(hasValidPrivatePayment({...booking,platform_commission_cents:1000,tutor_earnings_cents:4000}),false);
  assert.equal(hasValidPrivatePayment({...booking,payment_status:"unpaid"}),false);
  const classroom={price_cents:0,currency:"CAD",minimum_students:1,maximum_students:40,platform_commission_percent:15};
  const enrollment={price_cents:0,platform_commission_percent:15,platform_commission_cents:0,tutor_earnings_cents:0,
    currency:"CAD",payment_status:"not_required",enrollment_status:"confirmed",amount_paid_cents:0};
  assert.equal(hasValidGroupPricing(classroom),true);assert.equal(hasValidGroupPayment(enrollment,classroom),true);
  assert.equal(hasValidGroupPayment({...enrollment,platform_commission_percent:20},classroom),false);
  assert.equal(hasValidGroupPricing({...classroom,maximum_students:51}),false);
});
test("payment validation uses agreed limits and webhook rejects a changed percentage",()=>{
  assert.equal(validatePaymentAmount(5000,"group",getAgreementPricing(15)),true);
  assert.throws(()=>validatePaymentAmount(5001,"group",getAgreementPricing(15)));
  assert.throws(()=>validatePaymentAmount(5000,"group"));
  const payment={livemode:false,currency:"CAD",amount_cents:5000,payment_type:"group",
    platform_commission_percent:15,platform_commission_cents:750,tutor_earnings_cents:4250};
  const session={livemode:false,currency:"cad",amount_total:5000};
  const source={price_cents:5000,currency:"CAD",platform_commission_percent:15,platform_commission_cents:750,tutor_earnings_cents:4250};
  assert.equal(verifyWebhookFinancialSnapshot(payment,session,source).verified,true);
  assert.throws(()=>verifyWebhookFinancialSnapshot(payment,session,{...source,platform_commission_percent:20}));
  assert.throws(()=>verifyWebhookFinancialSnapshot({...payment,platform_commission_cents:1000,tutor_earnings_cents:4000},session,source));
});
