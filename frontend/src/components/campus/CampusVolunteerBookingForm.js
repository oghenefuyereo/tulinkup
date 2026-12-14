"use client";

import { useEffect, useState } from "react";
import Link from "next/link";

const API = "/api/profile/campus";

export default function CampusVolunteerBookingForm({ topics }) {
  const approvedTopics = topics.filter(topic => topic.applicationId);

  const [applicationId, setApplicationId] = useState(
    approvedTopics[0]?.applicationId || ""
  );

  const [date, setDate] = useState("");
  const [duration, setDuration] = useState("30");
  const [refresh, setRefresh] = useState(0);
  const [snapshot, setSnapshot] = useState(null);
  const [selection, setSelection] = useState(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [submitted, setSubmitted] = useState(false);

  const requestKey = JSON.stringify([
    applicationId, date, duration, refresh
  ]);

  const current = snapshot?.key === requestKey
    ? snapshot
    : null;

  const availability = current?.availability;

  const selected = selection?.key === requestKey &&
    availability?.slots.some(
      slot => slot.startsAt === selection.startsAt
    )
    ? selection.startsAt
    : null;

  useEffect(() => {
    if (!applicationId) return;

    const controller = new AbortController();

    async function load() {
      try {
        const params = new URLSearchParams({
          applicationId,
          duration
        });

        if (date) params.set("date", date);

        const response = await fetch(
          `${API}/volunteer-booking-slots?${params}`,
          {
            credentials: "same-origin",
            cache: "no-store",
            signal: controller.signal
          }
        );

        const data = await response.json();

        if (
          !response.ok ||
          data.success !== true ||
          !Array.isArray(data.availability?.slots)
        ) {
          throw new Error(data.message || "Unable to load availability.");
        }

        if (!controller.signal.aborted) {
          setSnapshot({
            key: requestKey,
            availability: data.availability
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
  }, [applicationId, date, duration, requestKey]);

  async function submit(event) {
    event.preventDefault();

    if (!selected || sending || submitted) return;

    setSending(true);
    setError("");

    try {
      const response = await fetch(`${API}/volunteer-bookings`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          applicationId,
          startsAt: selected,
          durationMinutes: Number(duration)
        })
      });

      const data = await response.json();

      if (!response.ok || data.success !== true) {
        if (response.status === 409) {
          setRefresh(value => value + 1);
        }
        throw new Error(data.message || "Unable to request this session.");
      }

      setSubmitted(true);
    } catch (err) {
      setError(err.message);
    } finally {
      setSending(false);
    }
  }

  if (submitted) {
    return (
      <div className="space-y-3 rounded-xl bg-emerald-50 p-4">
        <p role="status" className="font-bold text-emerald-800">
          Your LinkUp request has been sent.
        </p>
        <p className="text-sm text-emerald-800">
          Wait for the volunteer to accept your request.
        </p>
        <Link
          href="/dashboard/student/campus-bookings"
          className="text-sm font-bold text-[#26469b]"
        >
          View my campus sessions
        </Link>
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="space-y-4 rounded-xl border bg-slate-50 p-4">
      <h4 className="font-bold text-[#173472]">
        Request a free LinkUp
      </h4>

      <fieldset disabled={sending} className="space-y-3">
        <label className="block text-sm font-semibold">
          Course or subject
          <select
            value={applicationId}
            onChange={event => {
              setApplicationId(event.target.value);
              setDate("");
              setError("");
            }}
            className="mt-1 block w-full rounded-xl border bg-white p-3"
          >
            {approvedTopics.map(topic => (
              <option key={topic.applicationId} value={topic.applicationId}>
                {topic.topicName}
                {topic.courseCode ? ` · ${topic.courseCode}` : ""}
              </option>
            ))}
          </select>
        </label>

        <label className="block text-sm font-semibold">
          Date (volunteer&apos;s time zone)
          <input
            type="date"
            value={date || availability?.date || ""}
            onChange={event => {
              setDate(event.target.value);
              setError("");
            }}
            className="mt-1 block w-full rounded-xl border bg-white p-3"
          />
        </label>

        <label className="block text-sm font-semibold">
          Duration
          <select
            value={duration}
            onChange={event => {
              setDuration(event.target.value);
              setError("");
            }}
            className="mt-1 block w-full rounded-xl border bg-white p-3"
          >
            <option value="30">30 minutes</option>
            <option value="60">60 minutes</option>
          </select>
        </label>

        {!current && (
          <p role="status" className="text-sm text-slate-600">
            Loading available times...
          </p>
        )}

        {current?.error && (
          <div role="alert" className="text-sm text-red-700">
            <p>{current.error}</p>
            <button
              type="button"
              onClick={() => setRefresh(value => value + 1)}
              className="mt-2 font-bold text-[#26469b]"
            >
              Try again
            </button>
          </div>
        )}

        {availability && (
          <div className="space-y-2">
            <p className="text-xs text-slate-600">
              Volunteer time zone: {availability.timeZone || "Not set"}.
              Times below are shown in your local time zone.
            </p>

            {availability.slots.length === 0 ? (
              <p className="rounded-xl bg-white p-3 text-sm text-slate-600">
                No available times for this date. Try another day.
              </p>
            ) : (
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {availability.slots.map(slot => (
                  <button
                    key={slot.startsAt}
                    type="button"
                    aria-pressed={selected === slot.startsAt}
                    onClick={() => {
                      setSelection({
                        key: requestKey,
                        startsAt: slot.startsAt
                      });
                      setError("");
                    }}
                    className={`rounded-xl border p-3 text-xs font-bold ${
                      selected === slot.startsAt
                        ? "border-[#26469b] bg-[#26469b] text-white"
                        : "border-[#dce2ec] bg-white text-[#26469b]"
                    }`}
                  >
                    {new Date(slot.startsAt).toLocaleString(undefined, {
                      dateStyle: "medium",
                      timeStyle: "short"
                    })}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </fieldset>

      <div className="flex items-center justify-between">
        <span className="text-sm font-bold">Session price</span>
        <span className="font-extrabold text-emerald-700">Free</span>
      </div>

      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}

      <button
        type="submit"
        disabled={!selected || sending}
        className="w-full rounded-xl bg-[#26469b] px-5 py-3 text-sm font-bold text-white disabled:opacity-50"
      >
        {sending ? "Sending request..." : "Request LinkUp"}
      </button>
    </form>
  );
}
