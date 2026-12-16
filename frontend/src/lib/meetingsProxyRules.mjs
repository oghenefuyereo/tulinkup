const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SLUG = /^(?=.{3,60}$)[a-z0-9]+(?:-[a-z0-9]+)*$/;
export function validMeetingUserId(value) {
  return typeof value === "string" && /^[1-9]\d{0,18}$/.test(value) && BigInt(value) <= 9223372036854775807n;
}
export function meetingProxyTarget(method, rawSegments, query) {
  const segments = rawSegments ?? [];
  if (!Array.isArray(segments) || segments.some(s => typeof s !== "string" || s.length > 100 || !/^[a-zA-Z0-9-]+$/.test(s))) return null;
  const [a,b,c,d] = segments;
  const n = segments.length;
  let allowed = false;
  let keys = [];
  if (n === 0) {
    allowed = ["GET","POST"].includes(method);
    if (method === "GET") keys = ["filter","limit","offset"];
  } else if (n === 1 && ["preferences","booking-link","availability"].includes(a)) {
    allowed = (a === "availability" ? ["GET","POST"] : ["GET","PUT"]).includes(method);
  } else if (a === "availability" && n === 2 && UUID.test(b)) {
    allowed = ["PUT","DELETE"].includes(method);
  } else if (a === "book" && SLUG.test(b ?? "")) {
    allowed = (n === 2 && method === "GET") || (n === 3 && ((c === "slots" && method === "GET") || (c === "appointments" && method === "POST")));
    if (c === "slots") keys = ["date","duration"];
  } else if (a === "hosts" && n === 3 && validMeetingUserId(b) && c === "booking-page") {
    allowed = method === "GET";
  } else if (a === "email-invitation" && b === "stop" && n === 2) {
    allowed = method === "POST";
  } else if (a === "invitation-links" && b === "redeem" && n === 2) {
    allowed = method === "POST";
  } else if (UUID.test(a ?? "")) {
    if (n === 1) allowed = ["GET","PATCH"].includes(method);
    if (n === 2) {
      allowed = (method === "GET" && ["participants","participant-status","room","reschedule-slots","invitation-links"].includes(b)) ||
        (method === "POST" && ["cancel","participants","respond","reschedule","appointment-cancel","invitation-links"].includes(b));
      if (b === "reschedule-slots") keys = ["date","duration"];
    }
    if (n === 3) allowed = (b === "participants" && validMeetingUserId(c) && method === "DELETE") ||
      (b === "invitation-links" && UUID.test(c) && method === "DELETE") ||
      (b === "room" && ["start","join","end"].includes(c) && method === "POST");
  }
  if (!allowed || d !== undefined) return null;
  const seen = new Set();
  for (const [key,value] of query.entries()) {
    if (!keys.includes(key) || seen.has(key) || value.length > 40) return null;
    seen.add(key);
  }
  return "/api/meetings" + (n ? "/" + segments.join("/") : "") + (query.size ? "?" + query.toString() : "");
}
