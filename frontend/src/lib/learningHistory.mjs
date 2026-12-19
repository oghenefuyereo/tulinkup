// Read-only projections of existing student records; no new completion rules.
const text = (value, fallback = "") => typeof value === "string" && value.trim() ? value : fallback;
const numericId = value => /^[1-9]\d{0,18}$/.test(String(value ?? ""));
const uuid = value => typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
const minutes = value => Number.isSafeInteger(value) && value > 0 ? value : null;

export function tutoringHistory(bookings, studentId) {
  if (!Array.isArray(bookings) || !numericId(studentId)) throw Error("Invalid booking history");
  // Fail closed if an upstream response is ever scoped to a different account.
  if (bookings.some(b => String(b?.studentId) !== String(studentId))) throw Error("Invalid booking owner");
  return bookings.filter(b => numericId(b.id)).map(b => ({
    id: String(b.id), title: text(b.subject, "Tutoring session"), tutor: text(b.tutorName, "Tutor"),
    date: text(b.date), time: text(b.startTime), duration: minutes(b.duration),
    status: ({pending:"Pending approval", accepted:"Scheduled", completed:"Completed", cancelled:"Cancelled", declined:"Declined"})[b.status] ?? "Status unavailable",
    completed: b.status === "completed",
  })).sort((a,b) => (b.date+" "+b.time).localeCompare(a.date+" "+a.time));
}

export function groupHistory(enrollments) {
  if (!Array.isArray(enrollments)) throw Error("Invalid group history");
  return enrollments.filter(e => numericId(e?.id) && numericId(e.enrollment_id)).map(e => {
    const cancelled = e.status === "cancelled" || e.enrollment_status === "cancelled";
    const completed = !cancelled && e.status === "completed" && e.enrollment_status === "attended";
    const status = cancelled ? "Cancelled" : e.enrollment_status === "absent" ? "Missed" :
      completed ? "Attended" : e.status === "completed" ? "Class ended · attendance unconfirmed" :
      e.enrollment_status === "pending" ? "Pending enrolment" :
      e.status === "live" ? "In progress" : e.enrollment_status === "confirmed" ? "Scheduled" : "Status unavailable";
    return {id:String(e.enrollment_id), title:text(e.title,"Group class"), tutor:text(e.tutor_name,"Tutor"),
      date:text(e.scheduled_at), duration:minutes(e.duration_minutes), status, completed};
  }).sort((a,b) => b.date.localeCompare(a.date));
}

export function courseHistory(courses) {
  if (!Array.isArray(courses)) throw Error("Invalid course history");
  return courses.filter(c => uuid(c?.courseId) && c.enrolled === true && c.isOwner !== true &&
    ["self_paced","live","hybrid"].includes(c.format)).map(c => {
    const p = c.progress;
    const progress = p && Number.isInteger(p.percent) && p.percent >= 0 && p.percent <= 100 &&
      Number.isSafeInteger(p.done) && Number.isSafeInteger(p.total) && p.done >= 0 && p.done <= p.total
      ? {percent:p.percent,done:p.done,total:p.total} : null;
    const completed = p?.awarded === true;
    return {id:c.courseId, title:text(c.title,"Course"), tutor:text(c.tutorName,"Instructor"),
      format:c.format, date:text(c.lastOpenedAt), progress, completed,
      status:completed?"Certificate earned":!progress?"Progress unavailable":progress.percent===100?"Lessons complete · requirements pending":progress.done>0?"In progress":"Enrolled"};
  });
}

export function mergeCourseHistory(previous, next) {
  return [...new Map([...previous,...next].map(item => [item.id,item])).values()];
}

export function historyDate(item, booking = false) {
  if (!item.date) return "";
  if (booking) {
    // Booking dates are calendar dates, not UTC instants. Do not shift the day.
    const day = item.date.slice(0,10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return "";
    const value = new Date(day+"T12:00:00Z");
    if (!Number.isFinite(value.getTime())) return "";
    const time = /^([01]\d|2[0-3]):[0-5]\d/.test(item.time??"") ? " · "+item.time.slice(0,5) : "";
    return new Intl.DateTimeFormat(undefined,{dateStyle:"medium",timeZone:"UTC"}).format(value)+time;
  }
  const date = new Date(item.date);
  return Number.isFinite(date.getTime()) ? new Intl.DateTimeFormat(undefined,{dateStyle:"medium",timeStyle:"short"}).format(date) : "";
}
