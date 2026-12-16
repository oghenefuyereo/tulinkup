"use strict";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_ID = 9223372036854775807n;
const STATUS_ERRORS = {
  "22023": [400, "Invalid meeting information."],
  "22007": [400, "Invalid meeting date or time."],
  "22008": [400, "Invalid meeting date or time."],
  "42501": [403, "Meeting access unavailable."],
  P0404: [404, "Meeting or booking page not found."],
  P0409: [409, "The requested meeting action or time is no longer available."],
  P0429: [429, "Meeting request limit reached. Please try again shortly."],
  "23P01": [409, "This time is already reserved."],
  "23505": [409, "The requested meeting information is already in use."],
  "55P03": [503, "Meetings are temporarily busy."],
  "57014": [503, "Meetings are temporarily busy."],
  "40P01": [503, "Meetings are temporarily busy."],
  BOOKING_COMMIT_UNCERTAIN: [503, "The operation outcome is uncertain. Refresh before trying again."],
  BOOKING_ROLLBACK_FAILED: [503, "The meeting operation could not be safely completed."],
};

class MeetingError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}
function invalid() { throw new MeetingError(400, "Invalid meeting information."); }
function mapMeetingError(error) {
  if (error instanceof MeetingError) return error;
  if (Object.hasOwn(STATUS_ERRORS, error?.code)) {
    const [status, message] = STATUS_ERRORS[error.code];
    return new MeetingError(status, message, error.code);
  }
  return new MeetingError(503, "Meetings are temporarily unavailable.");
}
function validId(value) {
  if (typeof value === "number" && !Number.isSafeInteger(value)) return null;
  if (!["number", "string"].includes(typeof value)) return null;
  const id = String(value);
  return /^[1-9]\d{0,18}$/.test(id) && BigInt(id) <= MAX_ID ? id : null;
}
function id(value) { const result = validId(value); if (!result) invalid(); return result; }
function uuid(value) {
  if (typeof value !== "string" || !UUID.test(value)) invalid();
  return value.toLowerCase();
}
function fields(value, required = [], optional = []) {
  if (!value || typeof value !== "object" || Array.isArray(value) ||
      !required.every(key => Object.hasOwn(value, key)) ||
      Object.keys(value).some(key => !required.includes(key) && !optional.includes(key))) invalid();
  return value;
}
function empty(value) { fields(value ?? {}); }
function str(value, min, max) {
  if (typeof value !== "string" || value.length > max || value.trim().length < min || value.includes("\0")) invalid();
  return value.trim();
}
function choice(value, options) { if (!options.includes(value)) invalid(); return value; }
function integer(value, min, max) {
  if (!Number.isInteger(value) || value < min || value > max) invalid();
  return value;
}
function queryInt(value, min, max, fallback) {
  if (value === undefined && fallback !== undefined) return fallback;
  if (typeof value !== "string" || !/^(0|[1-9]\d{0,5})$/.test(value)) invalid();
  return integer(Number(value), min, max);
}
function boolean(value) { if (typeof value !== "boolean") invalid(); return value; }
function slug(value) {
  if (typeof value !== "string" || value.length < 3 || value.length > 60 || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(value)) invalid();
  return value;
}
function instant(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) invalid();
  const date = new Date(value);
  if (!Number.isFinite(date.getTime()) || date.toISOString() !== value) invalid();
  return value;
}
function date(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) invalid();
  const d = new Date(value + "T00:00:00.000Z");
  if (!Number.isFinite(d.getTime()) || d.toISOString().slice(0,10) !== value) invalid();
  return value;
}
function wallTime(value) {
  if (typeof value !== "string" || !/^(?:[01]\d|2[0-3]):(?:00|15|30|45)$|^24:00$/.test(value)) invalid();
  return value;
}
function appointmentDuration(value) {
  integer(value,15,120); if (value % 15 !== 0) invalid(); return value;
}
function meetingActor(user) {
  if (!user || !["student", "tutor"].includes(user.role) || !validId(user.userId))
    throw new MeetingError(403, "A student or tutor account is required.");
  return validId(user.userId);
}

// Fixed statements. Client input cannot select a function name or add SQL.
const RPC = Object.freeze({
  list: "SELECT public.meeting_list($1::bigint,$2::text,$3::integer,$4::integer) AS result",
  create: "SELECT public.meeting_create($1::bigint,$2::text,$3::text,$4::text,$5::text,$6::timestamptz,$7::integer,$8::integer) AS result",
  get: "SELECT public.meeting_get($1::bigint,$2::uuid) AS result",
  update: "SELECT public.meeting_update($1::bigint,$2::uuid,$3::text,$4::text) AS result",
  cancel: "SELECT public.meeting_cancel($1::bigint,$2::uuid) AS result",
  participants: "SELECT public.meeting_list_participants($1::bigint,$2::uuid) AS result",
  participantStatus: "SELECT public.meeting_participant_status($1::bigint,$2::uuid) AS result",
  invite: "SELECT public.meeting_invite($1::bigint,$2::uuid,$3::bigint) AS result",
  respond: "SELECT public.meeting_respond($1::bigint,$2::uuid,$3::text) AS result",
  remove: "SELECT public.meeting_remove_participant($1::bigint,$2::uuid,$3::bigint) AS result",
  preferences: "SELECT public.meeting_get_preferences($1::bigint) AS result",
  setPreferences: "SELECT public.meeting_set_preferences($1::bigint,$2::boolean,$3::text,$4::text) AS result",
  bookingLink: "SELECT public.meeting_get_booking_link($1::bigint) AS result",
  setBookingLink: "SELECT public.meeting_set_booking_link($1::bigint,$2::text,$3::text,$4::text,$5::boolean) AS result",
  availability: "SELECT public.meeting_list_availability($1::bigint) AS result",
  setAvailability: "SELECT public.meeting_set_availability($1::bigint,$2::uuid,$3::integer,$4::time,$5::time,$6::boolean) AS result",
  deleteAvailability: "SELECT public.meeting_delete_availability($1::bigint,$2::uuid) AS result",
  resolve: "SELECT public.meeting_resolve_booking_link($1::bigint,$2::text) AS result",
  slots: "SELECT public.meeting_list_booking_slots($1::bigint,$2::text,$3::date,$4::integer) AS result",
  rescheduleSlots: "SELECT public.meeting_list_reschedule_slots($1::bigint,$2::uuid,$3::date,$4::integer) AS result",
  hostBookingPage: "SELECT public.meeting_get_host_booking_page($1::bigint,$2::bigint) AS result",
  book: "SELECT public.meeting_book_appointment($1::bigint,$2::text,$3::bigint,$4::timestamptz,$5::integer) AS result",
  reschedule: "SELECT public.meeting_reschedule_appointment($1::bigint,$2::uuid,$3::timestamptz,$4::integer) AS result",
  cancelAppointment: "SELECT public.meeting_cancel_appointment($1::bigint,$2::uuid) AS result",
  room: "SELECT public.meeting_room_action($1::bigint,$2::uuid,$3::text) AS result",
});

function createMeetingTransactions({ database, transactions, scope, notificationsEnabled=()=>false }) {
  if (!database || !transactions) throw new TypeError("Meeting transaction dependencies required.");
  return async function transact(work, { notify = true } = {}) {
    let client;
    try {
      client = await transactions.beginBookingTransaction(database);
      if (notify) {
        await client.query("SELECT set_config('tulinkup.meeting_notification_scope',$1,true)", [scope]);
        if(notificationsEnabled())await client.query("SELECT set_config('tulinkup.meeting_notifications_enabled','true',true), set_config('tulinkup.meeting_cancellation_notices_enabled','true',true)");
      }
      const result = await work(client);
      await transactions.commitBookingTransaction(client);
      return result;
    } catch (error) {
      if (client) {
        try { await transactions.abortBookingTransaction(client); }
        catch (rollbackError) { throw mapMeetingError(rollbackError); }
      }
      throw mapMeetingError(error);
    } finally {
      if (client) transactions.releaseBookingTransaction(client);
    }
  };
}

async function executeMeetingRpc(client, operation, parameters) {
  if (!Object.hasOwn(RPC,operation)) throw new Error("Unsupported meeting RPC.");
  const response = await client.query(RPC[operation],parameters);
  const result = response.rows?.[0]?.result;
  if (response.rowCount !== 1 || !result || typeof result !== "object" || Array.isArray(result)) {
    throw new MeetingError(503,"Unable to verify meeting information.");
  }
  return result;
}

function createMeetingsService({ transact }) {
  const invoke = (operation,user,...args) => {
    const actor = meetingActor(user);
    return transact(client => executeMeetingRpc(client,operation,[actor,...args]));
  };
  const meeting = (operation,user,value,...args) => invoke(operation,user,uuid(value),...args);
  const info = body => { fields(body,["title","description"]); return [str(body.title,1,150),str(body.description,0,2000)]; };
  function availabilityArgs(body) {
    fields(body,["dayOfWeek","startTime","endTime","isEnabled"]);
    const start = wallTime(body.startTime), end = wallTime(body.endTime);
    if (start >= end || start === "24:00") invalid();
    return [integer(body.dayOfWeek,1,7),start,end,boolean(body.isEnabled)];
  }
  return {
    list(user,q) {
      fields(q,[],["filter","limit","offset"]);
      return invoke("list",user,choice(q.filter ?? "upcoming",["upcoming","history","all"]),
        queryInt(q.limit,1,50,20),queryInt(q.offset,0,10000,0));
    },
    create(user,b) {
      fields(b,["title","description","meetingType","meetingMode","durationMinutes","maxParticipants"],["startsAt"]);
      const type = choice(b.meetingType,["instant","scheduled"]);
      const mode = choice(b.meetingMode,["one_on_one","group"]);
      if (type === "instant" && b.startsAt != null) invalid();
      const start = type === "instant" ? null : instant(b.startsAt);
      return invoke("create",user,str(b.title,1,150),str(b.description,0,2000),type,mode,
        start,integer(b.durationMinutes,15,120),integer(b.maxParticipants,mode==="group"?3:2,mode==="group"?25:2));
    },
    get: (u,m) => meeting("get",u,m),
    update: (u,m,b) => meeting("update",u,m,...info(b)),
    cancel(u,m,b) { empty(b); return meeting("cancel",u,m); },
    participants: (u,m) => meeting("participants",u,m),
    participantStatus: (u,m) => meeting("participantStatus",u,m),
    invite(u,m,b) { fields(b,["userId"]); return meeting("invite",u,m,id(b.userId)); },
    respond(u,m,b) { fields(b,["action"]); return meeting("respond",u,m,choice(b.action,["accept","decline","leave"])); },
    remove: (u,m,target) => meeting("remove",u,m,id(target)),
    preferences: u => invoke("preferences",u),
    setPreferences(u,b) {
      fields(b,["appointmentsEnabled","invitationPolicy","timeZone"]);
      return invoke("setPreferences",u,boolean(b.appointmentsEnabled),
        choice(b.invitationPolicy,["connections","everyone","nobody"]),str(b.timeZone,1,100));
    },
    bookingLink: u => invoke("bookingLink",u),
    setBookingLink(u,b) {
      fields(b,["slug","title","description","isEnabled"]);
      return invoke("setBookingLink",u,slug(b.slug),str(b.title,1,150),str(b.description,0,2000),boolean(b.isEnabled));
    },
    availability: u => invoke("availability",u),
    createAvailability: (u,b) => invoke("setAvailability",u,null,...availabilityArgs(b)),
    updateAvailability: (u,a,b) => invoke("setAvailability",u,uuid(a),...availabilityArgs(b)),
    deleteAvailability: (u,a) => invoke("deleteAvailability",u,uuid(a)),
    resolve: (u,s) => invoke("resolve",u,slug(s)),
    slots(u,s,q) {
      fields(q,["date"],["duration"]);
      return invoke("slots",u,slug(s),date(q.date),appointmentDuration(queryInt(q.duration,15,120,30)));
    },
    hostBookingPage: (u,h) => invoke("hostBookingPage",u,id(h)),
    rescheduleSlots(u,m,q) {
      fields(q,[],["date","duration"]);
      return meeting("rescheduleSlots",u,m,q.date === undefined ? null : date(q.date),appointmentDuration(queryInt(q.duration,15,120,30)));
    },
    book(u,s,b) {
      fields(b,["hostId","startsAt","durationMinutes"]);
      return invoke("book",u,slug(s),id(b.hostId),instant(b.startsAt),appointmentDuration(b.durationMinutes));
    },
    reschedule(u,m,b) {
      fields(b,["startsAt","durationMinutes"]);
      return meeting("reschedule",u,m,instant(b.startsAt),appointmentDuration(b.durationMinutes));
    },
    cancelAppointment(u,m,b) { empty(b); return meeting("cancelAppointment",u,m); },
  };
}

module.exports = {
  MeetingError,mapMeetingError,validId,uuid,meetingActor,empty,
  createMeetingTransactions,executeMeetingRpc,createMeetingsService,
};
