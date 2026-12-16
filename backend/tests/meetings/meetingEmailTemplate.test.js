"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { renderMeetingEmail } = require("../../src/services/meetingEmailTemplate");
const { formatNotice } = require("../../src/services/meetingNotificationService");
const actionUrl="https://example.invalid/meetings/invite#token="+"ab".repeat(32)+"&email=1";
const options={heading:"You're invited to a meeting",summary:"Join a meeting on TuLinkUp.",startsAt:"2026-12-16T23:45:00Z",endsAt:"2026-12-17T00:15:00Z",actionLabel:"Join meeting",actionUrl,accountNote:"Verify your email first.",stopUrl:actionUrl+"&stop=1"};

test("cross-midnight schedule displays each date and explicit UTC in both alternatives",()=>{
  const {html,text}=renderMeetingEmail(options);
  for(const body of [html,text]) {
    assert.match(body,/Wednesday, December 16, 2026/);
    assert.match(body,/Thursday, December 17, 2026/);
    assert.match(body,/11:45\s*p\.m\. UTC/);
    assert.match(body,/12:15\s*a\.m\. UTC/);
  }
});
test("markup escapes copy and URL attributes and uses only the embedded logo",()=>{
  const {html}=renderMeetingEmail({...options,heading:'<script>alert("x")</script>',summary:'A & B',accountNote:'<img src=x>',actionUrl:actionUrl+'" data-bogus="true'});
  assert.ok(!html.includes('<script>'));
  assert.equal((html.match(/<img\b/g)||[]).length,1);
  assert.match(html,/src="cid:tulinkup-meetings-logo"/);
  assert.ok(!/<img[^>]+src="https?:/i.test(html));
  assert.match(html,/&lt;script&gt;/);
  assert.match(html,/A &amp; B/);
  assert.match(html,/&amp;email=1&quot; data-bogus=&quot;true/);
});
test("invalid, incomplete or reversed timestamps are rejected instead of inventing a meeting time",()=>{
  for(const extra of [{startsAt:'bad'}, {endsAt:null}, {endsAt:options.startsAt}, {startsAt:'2026-12-18T00:00:00Z'}]) assert.throws(()=>renderMeetingEmail({...options,...extra}));
});
test("all existing notification event types preserve the correct URL, CTA, subject and idempotency key",()=>{
  const origin="https://example.invalid",meetingId="12345678-1234-4234-8234-123456789abc",jobId="12345678-1234-4234-8234-123456789abe";
  const events={meeting_scheduled:"View meeting",meeting_invitation:"Join meeting",meeting_join_confirmed:"View meeting",meeting_changed:"View meeting",meeting_reminder_60:"Join meeting",meeting_reminder_15:"Join meeting",email_invitation:"Join meeting",email_reminder_15:"Join meeting"};
  for(const [eventType,label] of Object.entries(events)) {
    const external=eventType.startsWith('email_');
    const message=formatNotice({origin,jobId,invitation:external?{token:'ab'.repeat(32)}:null,authorization:{eventType,meetingId,email:'person@example.invalid',startsAt:options.startsAt,endsAt:options.endsAt}});
    const expected=external?actionUrl:origin+'/meetings/'+meetingId;
    assert.ok(message.text.includes(label+': '+expected));
    assert.ok(message.html.includes(label+'</a>'));
    assert.equal(message.text.includes('&stop=1'),external);
    assert.equal(message.idempotencyKey,'meeting-notice:'+jobId);
    assert.equal(message.to,'person@example.invalid');
    assert.equal(message.inlineMeetingLogo,true);
    assert.match(message.html,/src="cid:tulinkup-meetings-logo"/);
    assert.match(message.subject,/TuLinkUp/);
  }
});
