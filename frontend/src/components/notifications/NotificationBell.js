"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useAuth } from "@/context/AuthContext";
import { Icon } from "../Icons";

const content = {
  tutor_review_booking_reminder: {title:"Review your tutor",message:"Share feedback about your completed tutoring session.",href:"/dashboard/student"},
  tutor_review_group_reminder: {title:"Review your group class tutor",message:"Share feedback about the completed live class you attended.",href:"/dashboard/student/group-classes"},
  meeting_scheduled: {title: "Meeting scheduled", message: "Your meeting has been scheduled.", href: "/meetings"},
  meeting_join_confirmed: {title: "Meeting confirmed", message: "You are a confirmed participant.", href: "/meetings"},
  platform_announcement: {title:"New platform announcement",message:"TuLinkUp has posted an update.",href:"/announcements"},
  course_announcement: {title:"New course announcement",message:"Your instructor has posted an update."},
  course_assignment_due: {title:"Assignment deadline approaching",message:"Check your course for work due within 24 hours."},
  course_grade_published: {title:"Course grade published",message:"Your instructor has graded your work. Check your gradebook."},
  course_revision_requested: {title:"Assignment revision requested",message:"Your instructor has asked you to revise your work."},
  course_completed: {title:"Course completed",message:"Congratulations! Your course certificate is available."},
  course_makeup_requested: {title:"Makeup session requested",message:"A learner has requested a makeup session."},
  course_makeup_scheduled: {title:"Makeup session scheduled",message:"Check your course for the agreed schedule and instructions."},
  course_makeup_declined: {title:"Makeup session declined",message:"Check your course for the instructor’s response."},
  course_makeup_completed: {title:"Makeup session completed",message:"Your makeup attendance has been recorded."},
  course_makeup_due: {title:"Makeup session approaching",message:"Your scheduled makeup begins within an hour."},
  meeting_reminder_60: {title: "Meeting in about an hour", message: "Open Meetings to prepare for your upcoming meeting.", href: "/meetings"},
  meeting_reminder_15: {title: "Meeting starting soon", message: "Your meeting starts in about 15 minutes.", href: "/meetings"},
  meeting_invitation: {title: "Meeting invitation", message: "You have been invited to a meeting.", href: "/meetings"},
  meeting_invitation_accepted: {title: "Invitation accepted", message: "A participant accepted your meeting invitation.", href: "/meetings"},
  meeting_invitation_declined: {title: "Invitation declined", message: "A participant declined your meeting invitation.", href: "/meetings"},
  meeting_participant_left: {title: "Participant left", message: "A participant left your meeting.", href: "/meetings"},
  meeting_participant_removed: {title: "Meeting access changed", message: "You were removed from a meeting.", href: "/meetings"},
  meeting_appointment_booked: {title: "New appointment", message: "Someone booked an appointment with you.", href: "/meetings"},
  meeting_changed: {title: "Meeting updated", message: "A meeting was updated. Check your meeting details.", href: "/meetings"},
  meeting_cancelled: {title: "Meeting cancelled", message: "A meeting was cancelled.", href: "/meetings"},
  meeting_started: {title: "Meeting started", message: "Your host started a meeting.", href: "/meetings"},

  account_suspended: {
    title: "Account suspended",
    message: "Your account was suspended. Contact TuLinkUp Support for assistance.",
    accountNotice: true
  },
  account_removed: {
    title: "Account removed",
    message: "Your account was removed by an administrator.",
    accountNotice: true
  },
  account_reactivated: {
    title: "Account reactivated",
    message: "Your account access has been restored.",
    accountNotice: true
  },
  tutor_approved: { title: "Tutor profile approved", message: "Your tutor profile has been approved. Visit your dashboard to get started." },
  tutor_rejected: { title: "Tutor application update", message: "Your tutor profile is not currently approved. Visit your dashboard for next steps." },
  booking_requested_student: { title: "Booking request submitted", message: "Your booking request has been submitted. Wait for your tutor to respond.", href: "/dashboard/student" },
  booking_requested_tutor: { title: "New booking request", message: "A student requested a tutoring session. Review the request on your dashboard.", href: "/dashboard/tutor" },
  booking_accepted_student: { title: "Booking approved", message: "Your tutor accepted your booking. Visit your dashboard for session details.", href: "/dashboard/student" },
  booking_accepted_tutor: { title: "Booking accepted", message: "You accepted a student's booking request. Visit your dashboard for session details.", href: "/dashboard/tutor" },
  booking_declined_student: { title: "Booking declined", message: "Your tutor declined the booking request. Visit your dashboard for details.", href: "/dashboard/student" },
  booking_declined_tutor: { title: "Booking declined", message: "You declined a student's booking request.", href: "/dashboard/tutor" },
  booking_cancelled_student: { title: "Booking cancelled", message: "Your tutoring booking was cancelled.", href: "/dashboard/student" },
  booking_cancelled_tutor: { title: "Booking cancelled", message: "A student's tutoring booking was cancelled.", href: "/dashboard/tutor" },
  booking_completed_student: { title: "Session completed", message: "Your tutoring session was marked as completed.", href: "/dashboard/student" },
  booking_completed_tutor: { title: "Session completed", message: "You marked the tutoring session as completed.", href: "/dashboard/tutor" },
  session_reminder_60_student: { title: "Session in about an hour", message: "Check your dashboard for the start time and classroom details.", href: "/dashboard/student" },
  session_reminder_60_tutor: { title: "Session in about an hour", message: "Check your dashboard for the start time and classroom details.", href: "/dashboard/tutor" },
  session_reminder_15_student: { title: "Session starting soon", message: "Open your dashboard to get ready to join.", href: "/dashboard/student" },
  session_reminder_15_tutor: { title: "Session starting soon", message: "Open your dashboard to get ready to start the classroom.", href: "/dashboard/tutor" },
  classroom_started_student: { title: "Your classroom is open", message: "Your tutor started a classroom. Visit your dashboard to join.", href: "/dashboard/student" },
  classroom_student_joined_tutor: { title: "A student joined your classroom", message: "A student connected to your tutoring session.", href: "/dashboard/tutor" },
  session_missed_student: { title: "Attendance update", message: "We recorded classroom activity but have no record that you joined. Check your dashboard for session details.", href: "/dashboard/student" },
  session_missed_tutor: { title: "Attendance update", message: "A student joined your classroom, but we have no record that you joined. Check your dashboard for session details.", href: "/dashboard/tutor" },
};

export default function NotificationBell() {
  const {user}=useAuth();
  const [open, setOpen] = useState(false);
  const [data, setData] = useState(null);
  const [error, setError] = useState(false);
  const [reading, setReading] = useState(null);
  const root = useRef(null);
  const button = useRef(null);
  const sequence = useRef(0);
  const alive = useRef(false);

  const refresh = useCallback(async () => {
    const current = ++sequence.current;
    try {
      const res = await fetch("/api/notifications", { credentials: "same-origin", cache: "no-store", signal: AbortSignal.timeout(15000) });
      const result = await res.json();
      if (!res.ok || !result.success) throw new Error("Notifications unavailable");
      if (alive.current && current === sequence.current) {
        setData(result);
        setError(false);
      }
    } catch {
      if (alive.current && current === sequence.current) setError(true);
    }
  }, []);

  useEffect(() => {
    alive.current = true;
    const initialRefresh = setTimeout(refresh, 0);
    const interval = setInterval(() => {
      if (document.visibilityState === "visible") refresh();
    }, 15000);
    const onVisible = () => { if (document.visibilityState === "visible") refresh(); };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", refresh);
    return () => {
      alive.current = false;
      clearTimeout(initialRefresh);
      clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", refresh);
    };
  }, [refresh]);

  useEffect(() => {
    if (!open) return;
    const onPointer = (event) => { if (!root.current?.contains(event.target)) setOpen(false); };
    const onKey = (event) => {
      if (event.key === "Escape") { setOpen(false); button.current?.focus(); }
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  async function markRead(id) {
    if (reading) return;
    setReading(id);
    try {
      const res = await fetch(`/api/notifications/${encodeURIComponent(id)}/read`, {
        method: "POST", credentials: "same-origin", signal: AbortSignal.timeout(15000)
      });
      if (!res.ok) throw new Error("Unable to mark as read");
      if (alive.current) await refresh();
    } catch {
      if (alive.current) setError(true);
    } finally {
      if (alive.current) setReading(null);
    }
  }

  const count = data?.unreadCount || 0;
  return (
    <div ref={root} className="relative shrink-0">
      <button ref={button} type="button" title="Notifications"
        aria-label={count ? `Notifications, ${count} unread` : "Notifications"}
        aria-expanded={open} aria-controls="header-notification-panel"
        onClick={() => { if (!open) refresh(); setOpen(!open); }}
        className="relative grid h-10 w-10 place-items-center rounded-full text-[#26469b] transition hover:bg-[#edf1fa]">
        <Icon name="bell" className="h-5 w-5" />
        {count > 0 && <span aria-hidden="true" className="absolute right-0 top-0 grid min-h-5 min-w-5 place-items-center rounded-full bg-[#26469b] px-1 text-[10px] font-bold text-white">{count > 99 ? "99+" : count}</span>}
      </button>
      {open && (
        <section id="header-notification-panel" aria-label="Notifications"
          className="fixed left-3 right-3 top-[72px] z-50 max-h-[70vh] overflow-y-auto rounded-2xl border border-[#e3e7ef] bg-white shadow-lg sm:absolute sm:left-auto sm:right-0 sm:top-full sm:mt-2 sm:w-80">
          <div className="flex items-center justify-between gap-2 border-b border-[#e7eaf1] p-4">
            <h2 className="text-base font-bold text-[#17233d]">Notifications</h2>
            <span className="text-xs font-semibold text-[#68758c]">{count} unread</span>
          </div>
          {error && <div role="status" className="p-4 text-sm text-[#68758c]">Unable to load or update notifications. <button type="button" onClick={refresh} className="font-bold text-[#26469b] underline">Retry</button></div>}
          {!data && !error && <p role="status" className="p-4 text-sm text-[#68758c]">Loading notifications…</p>}
          {data && !data.notifications.length && <p className="p-5 text-sm text-[#68758c]">You&apos;re all caught up. New updates will appear here.</p>}
          {data?.notifications.map((item) => {
            const courseEducatorNotice = user?.role==="student" && ["tutor_approved","tutor_rejected"].includes(item.event_type);
            const message = courseEducatorNotice ? {
              title:item.event_type==="tutor_approved"?"Educator access approved":"Educator application update",
              message:item.event_type==="tutor_approved"?"You can create courses from your educator workspace.":"Your course authoring access is not approved. Visit your educator workspace for next steps.",
              href:"/dashboard/workspace/educator"
            } : content[item.event_type];
            if (!message) return null;
            const courseLink = item.event_type.startsWith("course_") && /^[0-9a-f-]{36}$/i.test(item.course_id ?? "") ? "/courses/" + item.course_id : null;
            const href = courseLink || message.href || "/dashboard/tutor";
            return <article key={item.id} className={`border-b border-[#e7eaf1] p-4 last:border-b-0 ${item.read_at ? "" : "bg-[#f0f4fc]"}`}>
              <p className="text-sm font-bold text-[#17233d]">{message.title}{!item.read_at && <span className="ml-2 text-xs text-[#26469b]">New</span>}</p>
              <p className="mt-1 text-sm text-[#68758c]">{message.message}</p>
              <p className="mt-2 text-xs text-[#68758c]">{new Date(item.created_at).toLocaleString()}</p>
              <div className="mt-2 flex flex-wrap items-center gap-3 text-xs font-semibold">
                {!message.accountNotice && <Link
                  href={href}
                  onClick={async (event) => {
                    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;

                    event.preventDefault();
                    if (!item.read_at) {
                      try {
                        await fetch(
                          `/api/notifications/${encodeURIComponent(item.id)}/read`,
                          { method: "POST", credentials: "same-origin", signal: AbortSignal.timeout(5000) }
                        );
                      } catch {
                        // Continue to the dashboard if marking as read fails.
                      }
                    }

                    window.location.assign(href);
                  }}
                  className="text-[#26469b] underline"
                >
                  {courseLink ? "View course" : item.event_type==="platform_announcement" ? "View announcements" : "View dashboard"}
                </Link>}
                {!item.read_at && <button type="button" disabled={reading !== null} onClick={() => markRead(item.id)} className="text-[#26469b] underline disabled:opacity-50">{reading === item.id ? "Updating…" : "Mark as read"}</button>}
              </div>
            </article>;
          })}
        </section>
      )}
    </div>
  );
}
