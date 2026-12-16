"use strict";

const { escapeHtml } = require("./emailService");

const dateFormat = new Intl.DateTimeFormat("en-CA", {
  weekday: "long", month: "long", day: "numeric", year: "numeric", timeZone: "UTC"
});
const timeFormat = new Intl.DateTimeFormat("en-CA", {
  hour: "numeric", minute: "2-digit", timeZone: "UTC", hour12: true
});

function meetingTimes(startsAt, endsAt) {
  if (startsAt == null && endsAt == null) return [];
  if (startsAt == null || endsAt == null) throw new Error("Missing meeting schedule.");
  const start = new Date(startsAt), end = new Date(endsAt);
  if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime()) || end <= start) {
    throw new Error("Invalid meeting schedule.");
  }
  return [["Starts", start], ["Ends", end]].map(([label, value]) => ({
    label, date: dateFormat.format(value), time: timeFormat.format(value) + " UTC"
  }));
}

// Email-safe table layout and inline colors. The logo is a CID attachment, not a remote image.
// All supplied copy and links are escaped. The calling service constructs authorized URLs.
function renderMeetingEmail({ heading, summary, startsAt, endsAt, actionLabel, actionUrl,
  accountNote, stopUrl, cancelled = false }) {
  const times = meetingTimes(startsAt, endsAt);
  const schedule = times.length ? `
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background:#f3f6fc;border:1px solid #e0e7f2;border-radius:12px;">
      <tr><td style="padding:18px 20px 0;font-size:12px;line-height:18px;font-weight:bold;letter-spacing:.7px;color:#254494;">${cancelled ? "ORIGINAL MEETING TIME" : "MEETING TIME"} &middot; UTC</td></tr>
      ${times.map(({label,date,time}, i) => `<tr><td style="padding:14px 20px ${i === times.length - 1 ? '20px' : '14px'};${i ? 'border-top:1px solid #e0e7f2;' : ''}">
        <div style="font-size:13px;line-height:19px;color:#53627a;">${escapeHtml(label)}</div>
        <div style="margin-top:2px;font-size:20px;line-height:27px;font-weight:bold;color:#172e61;">${escapeHtml(time)}</div>
        <div style="margin-top:2px;font-size:14px;line-height:20px;color:#344563;">${escapeHtml(date)}</div>
      </td></tr>`).join("")}
    </table>` : "";
  const html = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(heading)} | TuLinkUp</title></head>
<body style="margin:0;padding:0;background:#f1f4f9;font-family:Arial,Helvetica,sans-serif;color:#172e61;-webkit-text-size-adjust:100%;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all;">${escapeHtml(summary)}</div>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" bgcolor="#f1f4f9" style="background:#f1f4f9;">
    <tr><td align="center" style="padding:28px 12px;">
      <!--[if mso]><table role="presentation" width="560" cellspacing="0" cellpadding="0" border="0"><tr><td><![endif]-->
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:560px;">
        <tr><td bgcolor="#203b7a" style="padding:24px 28px;background:#203b7a;border-radius:14px 14px 0 0;border-bottom:4px solid #ecc01b;">
          <table role="presentation" cellspacing="0" cellpadding="0" border="0">
            <tr><td width="44" valign="middle" style="padding-right:12px;"><img src="cid:tulinkup-meetings-logo" width="36" height="37" alt="" style="display:block;border:0;width:36px;height:37px;"></td>
              <td valign="middle"><div style="font-size:27px;line-height:34px;letter-spacing:-.7px;font-weight:bold;color:#ffffff;">Tu<span style="color:#f4ca35;">Link</span>Up</div>
              <div style="margin-top:3px;font-size:13px;line-height:19px;color:#e5edff;">Meetings</div></td></tr>
          </table>
        </td></tr>
        <tr><td bgcolor="#ffffff" style="padding:28px;background:#ffffff;border:1px solid #e0e7f2;border-top:0;border-radius:0 0 14px 14px;">
          <h1 style="margin:0 0 12px;font-size:26px;line-height:33px;font-weight:bold;letter-spacing:-.5px;color:#172e61;">${escapeHtml(heading)}</h1>
          <p style="margin:0 0 24px;font-size:15px;line-height:24px;color:#344563;">${escapeHtml(summary)}</p>
          ${schedule}
          ${actionUrl ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin-top:${times.length ? '24px' : '0'};">
            <tr><td align="center" bgcolor="#254494" style="background:#254494;border-radius:9px;mso-padding-alt:16px 24px;">
              <a href="${escapeHtml(actionUrl)}" style="display:block;border-radius:9px;padding:16px 24px;font-size:16px;line-height:22px;font-weight:bold;text-decoration:none;color:#ffffff;">${escapeHtml(actionLabel)}</a>
            </td></tr>
          </table>` : ""}
          <p style="margin:16px 0 0;font-size:13px;line-height:21px;color:#53627a;">${escapeHtml(accountNote)}</p>
          ${times.length && !cancelled ? '<p style="margin:12px 0 0;font-size:13px;line-height:21px;color:#53627a;">Times are shown in UTC. Open the meeting to see the time in your local time zone.</p>' : ''}
          ${stopUrl ? `<p style="margin:24px 0 0;padding-top:18px;border-top:1px solid #e0e7f2;font-size:13px;line-height:21px;color:#53627a;">Not expecting this invitation? You can ignore this email or <a href="${escapeHtml(stopUrl)}" style="color:#254494;text-decoration:underline;">stop reminders for this invitation</a>. Stopping reminders also invalidates your invitation link.</p>` : ''}
        </td></tr>
        <tr><td align="center" style="padding:20px 12px 0;font-size:12px;line-height:19px;color:#53627a;">TuLinkUp &middot; By Inovenatic Group<br>This is an automated meeting email.</td></tr>
      </table>
      <!--[if mso]></td></tr></table><![endif]-->
    </td></tr>
  </table>
</body></html>`;
  const text = ["TuLinkUp | Meetings", heading, summary,
    ...(cancelled && times.length ? ["Original meeting time (UTC):"] : []),
    ...times.map(({label,date,time}) => `${label}: ${date}, ${time}`),
    ...(actionUrl ? [`${actionLabel}: ${actionUrl}`] : []), accountNote,
    ...(times.length && !cancelled ? ["Times are shown in UTC. Open the meeting to see the time in your local time zone."] : []),
    ...(stopUrl ? ["If you were not expecting this invitation, you can ignore this email.",
      `Stop reminders for this invitation (also invalidates the invitation link): ${stopUrl}`] : []),
    "TuLinkUp | By Inovenatic Group\nThis is an automated meeting email."
  ].join("\n\n");
  return { html, text, inlineMeetingLogo: true };
}

module.exports = { renderMeetingEmail };
