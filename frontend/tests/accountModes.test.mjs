import test from "node:test";
import assert from "node:assert/strict";
import { ACCOUNT_MODES, accountModePath, accountModeFromPath, preferenceKey, readAccountMode, writeAccountMode } from "../src/lib/accountModes.mjs";
function storage() {
  const items = new Map();
  return { getItem: key => items.get(key) ?? null, setItem: (key,value) => items.set(key,value) };
}
test("three exact mode names and fixed same-origin paths", () => {
  assert.deepEqual(ACCOUNT_MODES.map(x=>x.label), ["Learner","Educator","Professional"]);
  for (const mode of ACCOUNT_MODES) assert.equal(accountModeFromPath(accountModePath(mode.id)),mode.id);
  for (const bad of ["admin","constructor","../admin","https://example.com",null]) assert.equal(accountModePath(bad),null);
});
test("defaults preserve legacy roles and stored preferences are isolated per personal identity", () => {
  const store = storage(), learner = {id:"1",role:"student"}, tutor = {id:"2",role:"tutor"};
  assert.equal(readAccountMode(store,learner),"learner");
  assert.equal(readAccountMode(store,tutor),"educator");
  assert.equal(writeAccountMode(store,learner,"professional"),true);
  assert.equal(readAccountMode(store,learner),"professional");
  assert.equal(readAccountMode(store,tutor),"educator");
  assert.equal(writeAccountMode(store,tutor,"learner"),true);
  assert.equal(readAccountMode(store,tutor),"learner");
  assert.equal(tutor.role,"tutor");
  assert.equal(learner.role,"student");
});
test("invalid preferences or unavailable browser storage fall back without granting access", () => {
  const store=storage(), user={id:1,role:"student"}, admin={id:1,role:"admin"};
  store.setItem(preferenceKey(user),"admin");
  assert.equal(readAccountMode(store,user),"learner");
  assert.equal(writeAccountMode(store,user,"admin"),false);
  assert.equal(writeAccountMode(store,admin,"educator"),false);
  assert.equal(readAccountMode(store,admin),null);
  assert.equal(readAccountMode(store,null),null);
  const denied={getItem(){throw Error("denied");},setItem(){throw Error("denied");}};
  assert.equal(readAccountMode(denied,user),"learner");
  assert.equal(writeAccountMode(denied,user,"professional"),false);
});
