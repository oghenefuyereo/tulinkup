"use client";

import { useEffect, useState } from "react";
import Link from "next/link";

const API = "/api/profile/campus/volunteer-bookings";

export default function CampusVolunteerBookings() {
  const [page, setPage] = useState(1);
  const [refresh, setRefresh] = useState(0);
  const [snapshot, setSnapshot] = useState(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const requestKey = `${page}:${refresh}`;

  const current = snapshot?.key === requestKey
    ? snapshot
    : null;

  useEffect(() => {
    const controller = new AbortController();

    async function load() {
      try {
        const response = await fetch(`${API}?page=${page}`, {
          credentials: "same-origin",
          cache: "no-store",
          signal: controller.signal
        });

        const data = await response.json();

        if (!response.ok || data.success !== true ||
            !Array.isArray(data.bookings)) {
          throw new Error(data.message || "Unable to load campus sessions.");
        }

        if (!controller.signal.aborted) {
          setSnapshot({
            key: requestKey,
            data,
            receivedAt: Date.now()
          });
        }
      } catch (err) {
        if (!controller.signal.aborted) {
          setSnapshot({ key: requestKey, error: err.message });
        }
      }
    }

    void load();
    return () => controller.abort();
  }, [page, requestKey]);

  async function respond(bookingId, action) {
    if (busy) return;

    if (
      ["cancel", "decline"].includes(action) &&
      !window.confirm(`Are you sure you want to ${action} this request?`)
    ) return;

    setBusy(bookingId);
    setError("");
    setNotice("");

    try {
      const response = await fetch(`${API}/${bookingId}/respond`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action })
      });

      const data = await response.json();

      if (!response.ok || data.success !== true) {
        if (response.status === 409) {
          setRefresh(value => value + 1);
        }
        throw new Error(data.message || "Unable to update the booking.");
      }

      setNotice(`Your Campus booking has been ${data.status}.`);
      setRefresh(value => value + 1);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy("");
    }
  }

  const bookings = current?.data?.bookings || [];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-3xl font-extrabold text-[#173472]">
            My Campus Sessions
          </h1>
          <p className="mt-2 text-sm text-slate-600">
            Manage your free campus tutoring requests and sessions.
          </p>
        </div>

        <Link href="/campus"
          className="rounded-xl bg-[#26469b] px-4 py-3 text-sm font-bold text-white">
          Find peer tutors
        </Link>
      </div>

      <button
        type="button"
        disabled={Boolean(busy)}
        onClick={() => setRefresh(value => value + 1)}
        className="text-sm font-bold text-[#26469b] disabled:opacity-50"
      >
        Refresh sessions
      </button>

      {notice && <p role="status" className="text-sm text-emerald-700">{notice}</p>}
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}

      {!current && <p role="status">Loading campus sessions...</p>}

      {current?.error && (
        <p role="alert" className="rounded-xl bg-red-50 p-4 text-red-700">
          {current.error}
        </p>
      )}

      {current?.data && !bookings.length && (
        <section className="panel space-y-3 p-6">
          <h2 className="font-bold">No campus sessions yet</h2>
          <p className="text-sm text-slate-600">
            Find a campus volunteer and request your first LinkUp.
          </p>
          <Link href="/campus" className="text-sm font-bold text-[#26469b]">
            Browse campus tutors
          </Link>
        </section>
      )}

      {bookings.map(booking => {
        const volunteering = booking.participantRole === "volunteer";
        const future = new Date(booking.startsAt).getTime() > current.receivedAt;

        const classroomsEnabled =
          current.data.classroomsEnabled === true;

        const past =
          new Date(booking.endsAt).getTime() <= current.receivedAt;


        return (
          <article key={booking.bookingId} className="panel space-y-4 p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="text-xs font-semibold text-[#26469b]">
                  {volunteering ? "Volunteer tutoring" : "Learning session"}
                </p>

                <h2 className="mt-1 text-lg font-bold text-[#173472]">
                  {booking.topicName}
                  {booking.courseCode ? ` · ${booking.courseCode}` : ""}
                </h2>

                <p className="text-sm text-slate-600">
                  With {volunteering
                    ? booking.studentName
                    : booking.volunteerName}
                </p>
              </div>

              <div className="flex flex-wrap gap-2">
                <span className="rounded-full bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-800">
                  Free
                </span>
                <span className="rounded-full bg-[#edf1fa] px-3 py-1 text-xs font-semibold capitalize text-[#26469b]">
                  {booking.status}
                </span>
              </div>
            </div>

            <p className="text-sm text-slate-600">
              {booking.institutionName}
            </p>

            <p className="font-semibold">
              {new Date(booking.startsAt).toLocaleString(undefined, {
                dateStyle: "medium",
                timeStyle: "short"
              })} · {booking.durationMinutes} minutes
            </p>

            {booking.status === "pending" && (
              <p className="text-sm text-slate-600">
                {future
                  ? "Waiting for the volunteer to respond."
                  : "The requested start time has passed."}
              </p>
            )}

            {booking.status === "accepted" && (
              <p className="text-sm text-slate-600">
                {past
                  ? "The scheduled session time has ended."
                  : classroomsEnabled
                    ? future
                      ? "Your classroom opens at the scheduled time."
                      : "Open the classroom to check session availability."
                    : "Session confirmed. Live classroom access is coming soon."}
              </p>
            )}

            <div className="flex flex-wrap gap-3">
              {booking.status === "accepted" && classroomsEnabled && (
                <Link
                  href={`/campus/classroom/${booking.bookingId}`}
                  className="rounded-xl bg-[#26469b] px-4 py-2 text-sm font-bold text-white"
                >
                  {past
                    ? "View Classroom"
                    : volunteering
                      ? "Start Live Session"
                      : "Join Live Session"}
                </Link>
              )}

              {booking.status === "pending" && volunteering && (
                <>
                  {future && (
                    <button type="button" disabled={Boolean(busy)}
                      onClick={() => void respond(booking.bookingId, "accept")}
                      className="rounded-xl bg-[#26469b] px-4 py-2 text-sm font-bold text-white disabled:opacity-50">
                      Accept
                    </button>
                  )}

                  <button type="button" disabled={Boolean(busy)}
                    onClick={() => void respond(booking.bookingId, "decline")}
                    className="rounded-xl border px-4 py-2 text-sm font-bold text-red-700 disabled:opacity-50">
                    Decline
                  </button>
                </>
              )}

              {(
                (booking.status === "pending" && !volunteering) ||
                (booking.status === "accepted" && future)
              ) && (
                <button type="button" disabled={Boolean(busy)}
                  onClick={() => void respond(booking.bookingId, "cancel")}
                  className="rounded-xl border px-4 py-2 text-sm font-bold text-red-700 disabled:opacity-50">
                  Cancel booking
                </button>
              )}
            </div>
          </article>
        );
      })}

      {current?.data && (current.data.hasMore || page > 1) && (
        <div className="flex items-center justify-between">
          <button type="button" disabled={page === 1 || Boolean(busy)}
            onClick={() => setPage(value => value - 1)}
            className="text-sm font-bold text-[#26469b] disabled:opacity-40">
            Previous
          </button>

          <span className="text-sm">Page {page}</span>

          <button type="button" disabled={!current.data.hasMore || Boolean(busy) || page >= 1000}
            onClick={() => setPage(value => value + 1)}
            className="text-sm font-bold text-[#26469b] disabled:opacity-40">
            Next
          </button>
        </div>
      )}
    </div>
  );
}
