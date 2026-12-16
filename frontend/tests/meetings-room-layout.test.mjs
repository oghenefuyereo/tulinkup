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
test("Focused room has no desktop, mobile or recommendations sidebars", () => {
  const source = readFileSync(focusedRoute, "utf8");
  assert.doesNotMatch(source, /FeedSidebar|MobileNav|FeedRightSidebar|getPlatformData|PlatformLayout/);
  assert.match(source, /<MeetingRoom key=\{meetingId\}/);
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

test("Only an exact room URL uses the compact header", async () => {
  const routes = readFileSync(new URL("../src/lib/platformRoutes.js", import.meta.url), "utf8");
  const { isMeetingRoomRoute, isPlatformRoute } = await import("data:text/javascript;base64," + Buffer.from(routes).toString("base64"));
  const room = "/meetings/12345678-1234-4234-8234-123456789abc/room";
  assert.equal(isMeetingRoomRoute(room), true);
  assert.equal(isMeetingRoomRoute(room + "/"), true);
  for (const other of [null, undefined, "/", "/meetings", "/meetings/settings", "/meetings/book/sample-host", "/meetings/12345678-1234-4234-8234-123456789abc", room + "/extra", "/classroom/booking/1"]) {
    assert.equal(isMeetingRoomRoute(other), false);
  }
  assert.equal(isPlatformRoute("/meetings"), true);
  assert.equal(isPlatformRoute("/meetings/settings"), true);
});
test("Compact room header retains TuLinkUp branding but not the normal menu", () => {
  const header = readFileSync(new URL("../src/components/Header.js", import.meta.url), "utf8");
  const focused = header.slice(header.indexOf("if (isMeetingRoomRoute(pathname))"), header.indexOf("if (isPlatformRoute(pathname) || isDashboardRoute)"));
  assert.match(focused, /<Logo\s*\/>/);
  assert.doesNotMatch(focused, /role="search"|NotificationBell|UserAvatar|<form/);
});
test("Normal platform layout continues to render desktop and mobile navigation", () => {
  const layout = readFileSync(new URL("../src/components/feed/PlatformLayout.js", import.meta.url), "utf8");
  assert.match(layout, /<FeedSidebar\s*\/>/);
  assert.match(layout, /<MobileNav\s*\/>/);
  assert.match(layout, /<FeedRightSidebar/);
});
