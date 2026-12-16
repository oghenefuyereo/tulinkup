import { readFileSync, existsSync } from "node:fs";
import assert from "node:assert/strict";
import test from "node:test";

const oldRoute = new URL("../src/app/(platform)/meetings/[meetingId]/room/page.js", import.meta.url);
const focusedRoute = new URL("../src/app/(focused)/meetings/[meetingId]/room/page.js", import.meta.url);
const roomComponent = new URL("../src/components/meetings/MeetingRoom.js", import.meta.url);
const landing = new URL("../src/app/(platform)/meetings/page.js", import.meta.url);
const settings = new URL("../src/app/(platform)/meetings/settings/page.js", import.meta.url);

test("Only one meeting room page resolves to the existing URL", () => {
  assert.ok(existsSync(focusedRoute));
  assert.ok(!existsSync(oldRoute));
});
test("Focused room preserves both navigation surfaces without marketplace recommendations", () => {
  const source = readFileSync(focusedRoute, "utf8");
  assert.match(source, /<FeedSidebar\s*\/>/);
  assert.match(source, /<MobileNav\s*\/>/);
  assert.doesNotMatch(source, /FeedRightSidebar|getPlatformData|PlatformLayout/);
});
test("Dashboard and settings remain in the original platform layout", () => {
  assert.ok(existsSync(landing));
  assert.ok(existsSync(settings));
});
test("Video retains join, disconnect, host end and fail-closed authorization", () => {
  const source = readFileSync(roomComponent, "utf8");
  assert.match(source, /<MeetingGate>/);
  assert.match(source, /if\(!data\.room\.canJoin\)setConnection\(null\)/);
  assert.match(source, /room\.canJoin&&<button/);
  assert.match(source, /onDisconnected=\{disconnect\}/);
  assert.match(source, /room\?\.canEnd&&<button/);
  assert.match(source, /<VideoConference\/>/);
  assert.match(source, /video=\{false\} audio=\{false\}/);
});
