"use client";

import { useEffect, useState } from "react";

const API = "/api/profile/campus/volunteer-activity";

function formatDuration(seconds) {
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;

  if (seconds > 0 && minutes === 0) {
    return "Less than 1 min";
  }

  if (!hours) return `${minutes} min`;

  return `${hours} hr${hours === 1 ? "" : "s"} ${remainder} min`;
}

export default function CampusVolunteerActivity() {
  const [page, setPage] = useState(1);
  const [refresh, setRefresh] = useState(0);
  const [snapshot, setSnapshot] = useState(null);

  const key = `${page}:${refresh}`;

  const current = snapshot?.key === key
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

        if (!response.ok || data.success !== true) {
          throw new Error("Unable to load volunteer activity.");
        }

        if (controller.signal.aborted) return;

        if (data.enabled === false) {
          setSnapshot({ key, disabled: true });
          return;
        }

        if (!data.activity || !Array.isArray(data.activity.sessions)) {
          throw new Error("Volunteer activity is unavailable.");
        }

        setSnapshot({
          key,
          data: data.activity
        });

      } catch {
        if (!controller.signal.aborted) {
          setSnapshot({
            key,
            error: "Unable to load volunteer activity."
          });
        }
      }
    }

    void load();

    return () => controller.abort();
  }, [key, page]);

  if (current?.disabled) return null;

  return (
    <section className="panel space-y-5 p-5">

      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-bold text-[#173472]">
          My volunteer activity
        </h2>

        <button
          type="button"
          onClick={() => setRefresh(value => value + 1)}
          className="text-sm font-semibold text-[#26469b]"
        >
          Refresh activity
        </button>
      </div>

      {!current && (
        <p role="status" className="text-sm text-slate-600">
          Loading volunteer activity...
        </p>
      )}

      {current?.error && (
        <p role="alert" className="text-sm text-red-700">
          {current.error}
        </p>
      )}

      {current?.data && (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {[
              {
                name: "Volunteer hours",
                value: formatDuration(current.data.verifiedSeconds)
              },
              {
                name: "Verified sessions",
                value: current.data.verifiedSessions
              },
              {
                name: "Students helped",
                value: current.data.studentsHelped
              },
              {
                name: "Approved topics",
                value: current.data.approvedTopics
              }
            ].map(item => (
              <div
                key={item.name}
                className="rounded-xl border border-slate-100 bg-slate-50 p-4"
              >
                <p className="text-xs font-semibold text-slate-600">
                  {item.name}
                </p>

                <p className="mt-2 text-xl font-extrabold text-[#173472]">
                  {item.value}
                </p>
              </div>
            ))}
          </div>

          <p className="text-xs leading-relaxed text-slate-600">
            Volunteer time is based on verified shared classroom attendance.
            TuLinkUp-recorded hours are not official institutional volunteer
            hours unless recognized by your institution.
          </p>

          <div className="space-y-3 border-t border-slate-100 pt-5">
            <h3 className="font-bold text-[#173472]">
              Volunteer session history
            </h3>

            {current.data.sessions.length === 0 && (
              <p className="rounded-xl bg-slate-50 p-4 text-sm text-slate-600">
                No completed volunteer sessions yet.
              </p>
            )}

            {current.data.sessions.map(session => (
              <article
                key={session.bookingId}
                className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-slate-200 p-4"
              >
                <div className="space-y-1">
                  <h4 className="font-bold text-[#173472]">
                    {session.topicName}
                    {session.courseCode
                      ? ` · ${session.courseCode}`
                      : ""}
                  </h4>

                  <p className="text-xs text-slate-600">
                    {session.institutionName}
                  </p>

                  <p className="text-xs text-slate-600">
                    {new Date(session.startsAt).toLocaleString(undefined, {
                      dateStyle: "medium",
                      timeStyle: "short"
                    })}
                  </p>
                </div>

                <div className="text-right">
                  <span className={`rounded-full px-3 py-1 text-xs font-semibold ${
                    session.verifiedSeconds > 0
                      ? "bg-emerald-50 text-emerald-700"
                      : "bg-slate-100 text-slate-600"
                  }`}>
                    {session.verifiedSeconds > 0
                      ? formatDuration(session.verifiedSeconds)
                      : "No verified time"}
                  </span>

                  <p className="mt-2 text-xs text-slate-500">
                    Scheduled: {session.durationMinutes} min
                  </p>
                </div>
              </article>
            ))}

            {(page > 1 || current.data.hasMore) && (
              <div className="flex items-center justify-between">
                <button
                  type="button"
                  disabled={page === 1}
                  onClick={() => setPage(value => value - 1)}
                  className="text-sm font-semibold text-[#26469b] disabled:opacity-40"
                >
                  Previous
                </button>

                <span className="text-xs text-slate-500">
                  Page {page}
                </span>

                <button
                  type="button"
                  disabled={!current.data.hasMore || page >= 1000}
                  onClick={() => setPage(value => value + 1)}
                  className="text-sm font-semibold text-[#26469b] disabled:opacity-40"
                >
                  Next
                </button>
              </div>
            )}
          </div>
        </>
      )}
    </section>
  );
}
