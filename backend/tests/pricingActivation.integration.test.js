"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {randomBytes}=require("node:crypto");
const {Pool}=require("pg");
const path=require("node:path");

test("real pricing transaction: authorization, proof, version, audit and rollback",async t=>{
  const socket=process.env.PRICING_TEST_SOCKET;
  assert.ok(socket && path.isAbsolute(socket) && /tlpricing6b-/.test(socket),"Only the private disposable pricing socket is allowed");
  const db=new Pool({host:socket,port:55437,user:"pricing_test",database:"postgres",ssl:false});
  t.after(()=>db.end());
  const applicationDb={async connect(){
    const client=await db.connect();
    try {await client.query("SET ROLE tulinkup_backend");const release=client.release.bind(client);client.release=()=>release(true);return client;}
    catch(e){client.release(true);throw e;}
  }};
  const filename=require.resolve("../src/config/db");
  require.cache[filename]={id:filename,filename,loaded:true,exports:applicationDb};
  process.env.PLATFORM_PRICING_EDITING_ENABLED="true";
  process.env.NODE_ENV="test";
  const {updateAdminPricing}=require("../src/services/adminPricingUpdateService");
  const {digest,intentDigest}=require("../src/services/adminMfaState");
  const action="platform_pricing_update",target="1";
  const session=randomBytes(32).toString("hex");
  const actor={userId:"7",role:"admin",sessionVersion:1,sessionDigest:session,adminAccess:{tier:"super_admin"}};
  await db.query("INSERT INTO public.admin_mfa_sessions(digest,user_id,session_version,expires_at) VALUES($1,7,1,now()+interval '1 hour')",[session]);
  const input={expectedVersion:1,reason:"PLATFORM_CONFIGURATION",minPrivateHourlyRateCents:100,maxPrivateHourlyRateCents:4000,minGroupPriceCents:100,maxGroupPriceCents:1500,maxGroupStudents:25,maxGroupRevenueCents:30000,platformCommissionPercent:27};
  async function proof(body){
    const p=randomBytes(32).toString("hex");
    await db.query("INSERT INTO public.admin_mfa_step_up VALUES($1,$2,$3,now()+interval '2 minutes')",[digest(p),session,intentDigest(action,target,body)]);
    return p;
  }
  const baseline=await db.query("SELECT * FROM public.platform_settings WHERE id=1");
  assert.equal(baseline.rows[0].pricing_version,1);
  assert.equal(baseline.rows[0].pricing_editing_ready,true);
  await assert.rejects(updateAdminPricing({...actor,adminAccess:{tier:"admin"}},input,null),{statusCode:403});
  await assert.rejects(updateAdminPricing(actor,input,null),{statusCode:403});
  const p=await proof(input);
  await assert.rejects(updateAdminPricing(actor,{...input,platformCommissionPercent:28},p),{statusCode:403});
  const result=await updateAdminPricing(actor,input,p);
  assert.equal(result.pricingVersion,2);assert.equal(result.tutorRevenuePercent,73);
  const {rows:[current]}=await db.query("SELECT * FROM public.platform_settings WHERE id=1");
  assert.equal(current.pricing_version,2);assert.equal(Number(current.platform_commission_percent),27);
  assert.equal(current.paid_tutoring_enabled,false);assert.equal(current.tutor_transfers_enabled,false);
  const {rows:[audit]}=await db.query("SELECT * FROM public.admin_audit_logs");
  assert.equal(audit.action,"PLATFORM_SETTINGS_UPDATED");assert.equal(audit.previous_values.platform_commission_percent,20);assert.equal(audit.new_values.platform_commission_percent,27);
  assert.equal((await db.query("SELECT count(*)::int AS n FROM public.admin_mfa_step_up WHERE digest=$1",[digest(p)])).rows[0].n,0);
  await assert.rejects(updateAdminPricing(actor,input,p),{statusCode:409});
  const next={...input,expectedVersion:2,platformCommissionPercent:30};
  const p2=await proof(next);
  // Force an audit failure using the isolated fixture owner. The real transaction
  // must roll back the settings mutation and proof consumption together.
  await db.query("ALTER TABLE public.admin_audit_logs ADD CONSTRAINT synthetic_audit_failure CHECK (false) NOT VALID");
  await assert.rejects(updateAdminPricing(actor,next,p2));
  const after=await db.query("SELECT pricing_version,platform_commission_percent FROM public.platform_settings WHERE id=1");
  assert.equal(after.rows[0].pricing_version,2);assert.equal(Number(after.rows[0].platform_commission_percent),27);
  assert.equal((await db.query("SELECT count(*)::int AS n FROM public.admin_mfa_step_up WHERE digest=$1",[digest(p2)])).rows[0].n,1);
  await db.query("ALTER TABLE public.admin_audit_logs DROP CONSTRAINT synthetic_audit_failure");
  await db.query("INSERT INTO public.revoked_auth_sessions VALUES($1)",[session]);
  await assert.rejects(updateAdminPricing(actor,next,p2),{statusCode:403});
  const booked=(await db.query("SELECT * FROM public.bookings WHERE id=1")).rows[0];
  assert.equal(booked.platform_commission_cents,500);assert.equal(booked.platform_commission_percent,20);
});
