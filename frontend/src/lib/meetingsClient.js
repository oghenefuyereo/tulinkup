export const MEETINGS_ENABLED = process.env.NEXT_PUBLIC_MEETINGS_ENABLED === "true";
export const MEETINGS_INVITATIONS_ENABLED = MEETINGS_ENABLED && process.env.NEXT_PUBLIC_MEETINGS_INVITATIONS_ENABLED === "true";
export const canUseMeetings = user => MEETINGS_ENABLED && ["student","tutor"].includes(user?.role) && user?.emailVerified === true && !user?.verificationRequired;
export async function meetingRequest(path="", {method="GET",body,signal}={}) {
  const response = await fetch("/api/meetings"+path,{
    method, cache:"no-store", credentials:"same-origin", signal:signal ?? AbortSignal.timeout(25000),
    ...(method === "GET" ? {} : {headers:{"Content-Type":"application/json"},body:JSON.stringify(body ?? {})})
  });
  const data = await response.json();
  if (!response.ok || data?.success !== true) {
    throw Object.assign(new Error(data?.message || "Meetings are temporarily unavailable."),{status:response.status});
  }
  return data;
}
export function meetingDate(value, zone) {
  if (!value) return "";
  return new Intl.DateTimeFormat(undefined,{dateStyle:"medium",timeStyle:"short",...(zone ? {timeZone:zone} : {})}).format(new Date(value));
}
export function localDateKey(zone) {
  const parts=Object.fromEntries(new Intl.DateTimeFormat("en-CA",{year:"numeric",month:"2-digit",day:"2-digit",timeZone:zone || "UTC"}).formatToParts(new Date()).map(p=>[p.type,p.value]));
  return parts.year+"-"+parts.month+"-"+parts.day;
}
export function localInputDate(value) {
  const date=new Date(value);
  return new Date(date.getTime()-date.getTimezoneOffset()*60000).toISOString().slice(0,16);
}
