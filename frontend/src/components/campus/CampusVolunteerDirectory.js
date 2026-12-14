"use client";

import { useEffect, useState } from "react";
import { Icon } from "@/components/Icons";
import Link from "next/link";
import CampusVolunteerBookingForm from "./CampusVolunteerBookingForm";

export default function CampusVolunteerDirectory({ memberships }) {
  const campuses = memberships.filter(
    membership =>
      membership.affiliationType === "student" &&
      membership.institutionEnabled === true
  );

  const [selectedId, setSelectedId] = useState("");
  const [draftSearch, setDraftSearch] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [refresh, setRefresh] = useState(0);
  const [snapshot, setSnapshot] = useState(null);
  const [bookingTarget, setBookingTarget] = useState(null);

  const campus = campuses.find(
    item => item.institutionId === selectedId
  ) || campuses[0];

  const institutionId = campus?.institutionId || "";

  const requestKey = JSON.stringify([
    institutionId, search, page, refresh
  ]);

  const result = snapshot?.key === requestKey
    ? snapshot
    : null;

  useEffect(() => {
    if (!institutionId) return;

    const controller = new AbortController();

    async function load() {
      try {
        const params = new URLSearchParams({
          institutionId,
          search,
          page: String(page)
        });

        const response = await fetch(
          `/api/profile/campus/volunteer-directory?${params}`,
          {
            cache: "no-store",
            credentials: "same-origin",
            signal: controller.signal
          }
        );

        const data = await response.json();

        if (
          !response.ok ||
          data.success !== true ||
          !Array.isArray(data.volunteers)
        ) {
          throw new Error(
            data.message || "Unable to retrieve volunteers."
          );
        }

        if (!controller.signal.aborted) {
          setSnapshot({ key: requestKey, data });
        }
      } catch (error) {
        if (!controller.signal.aborted) {
          setSnapshot({
            key: requestKey,
            error: error.message
          });
        }
      }
    }

    void load();

    return () => controller.abort();
  }, [institutionId, search, page, requestKey]);

  if (!campus) return null;

  const volunteers = result?.data?.volunteers || [];

  return (
    <section className="panel space-y-5 p-5">
      <div>
        <h2 className="text-xl font-extrabold text-[#173472]">
          Find volunteer peer tutors
        </h2>
        <p className="mt-2 text-sm text-slate-600">
          Get free academic support from approved
          TuLinkUp volunteers at your campus.
        </p>
      </div>

      <label className="block space-y-2 text-sm font-semibold">
        <span>Your campus</span>
        <select
          className="w-full rounded-xl border border-[#e3e7ef] bg-white p-3"
          value={institutionId}
          onChange={event => {
            setSelectedId(event.target.value);
            setPage(1);
          }}
        >
          {campuses.map(item => (
            <option
              key={item.institutionId}
              value={item.institutionId}
            >
              {item.institutionName}
            </option>
          ))}
        </select>
      </label>

      <form
        className="flex flex-col gap-2 sm:flex-row"
        onSubmit={event => {
          event.preventDefault();
          setSearch(draftSearch.trim());
          setPage(1);
          setRefresh(value => value + 1);
        }}
      >
        <input
          type="search"
          aria-label="Search volunteer tutors"
          placeholder="Search tutors, subjects or course codes"
          maxLength={100}
          value={draftSearch}
          onChange={event => setDraftSearch(event.target.value)}
          className="min-w-0 flex-1 rounded-xl border border-[#e3e7ef] p-3 text-sm"
        />

        <button
          type="submit"
          className="rounded-xl bg-[#26469b] px-5 py-3 text-sm font-bold text-white"
        >
          Search
        </button>
      </form>

      {!result && (
        <p role="status" className="text-sm text-slate-600">
          Finding campus volunteers...
        </p>
      )}

      {result?.error && (
        <div role="alert" className="rounded-xl bg-red-50 p-4">
          <p className="text-sm text-red-800">{result.error}</p>
          <button
            type="button"
            onClick={() => setRefresh(value => value + 1)}
            className="mt-2 text-sm font-bold text-[#26469b]"
          >
            Try again
          </button>
        </div>
      )}

      {result?.data && volunteers.length === 0 && (
        <div className="rounded-xl bg-slate-50 p-6 text-center">
          <p className="font-semibold text-[#173472]">
            No matching volunteer tutors
          </p>
          <p className="mt-2 text-sm text-slate-600">
            Try searching for another subject or course.
          </p>
        </div>
      )}

      {volunteers.map(volunteer => (
        <article
          key={volunteer.volunteerId}
          className="space-y-3 rounded-xl border border-[#e3e7ef] p-4"
        >
          <div className="flex items-start gap-3">
            <div className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-[#edf1fa] text-[#26469b]">
              <Icon name="user" className="h-6 w-6" />
            </div>

            <div className="min-w-0 flex-1">
              <h3 className="font-bold text-[#173472]">
                {volunteer.fullName}
                {volunteer.isSelf ? " (You)" : ""}
              </h3>
              <p className="text-sm text-slate-600">
                {campus.institutionName}
              </p>
              <p className="mt-1 text-xs font-semibold text-emerald-700">
                TuLinkUp-approved volunteer
              </p>
            </div>

            <span className="rounded-full bg-emerald-50 px-3 py-1 text-xs font-bold text-emerald-800">
              Free
            </span>
          </div>

          <div className="flex flex-wrap gap-2">
            {volunteer.topics.map(topic => (
              <span
                key={topic.topicName}
                className="rounded-full bg-[#edf1fa] px-3 py-1 text-xs font-medium text-[#26469b]"
              >
                {topic.topicName}
                {topic.courseCode ? ` · ${topic.courseCode}` : ""}
              </span>
            ))}
          </div>
          {!volunteer.isSelf &&
            volunteer.topics.some(topic => topic.applicationId) && (
              <button
                type="button"
                onClick={() => setBookingTarget(previous =>
                  previous?.key === requestKey &&
                  previous.volunteerId === volunteer.volunteerId
                    ? null
                    : {
                        key: requestKey,
                        volunteerId: volunteer.volunteerId
                      }
                )}
                className="w-full rounded-xl bg-[#26469b] px-4 py-3 text-sm font-bold text-white"
              >
                {bookingTarget?.key === requestKey &&
                  bookingTarget.volunteerId === volunteer.volunteerId
                    ? "Close booking"
                    : "LinkUp"}
              </button>
            )}

          {!volunteer.isSelf &&
            bookingTarget?.key === requestKey &&
            bookingTarget.volunteerId === volunteer.volunteerId && (
              <CampusVolunteerBookingForm
                key={`${requestKey}:${volunteer.volunteerId}`}
                topics={volunteer.topics}
              />
            )}
        </article>
      ))}

      {result?.data && (page > 1 || result.data.hasMore) && (
        <div className="flex items-center justify-between">
          <button
            type="button"
            disabled={page === 1}
            onClick={() => setPage(value => value - 1)}
            className="text-sm font-semibold text-[#26469b] disabled:opacity-40"
          >
            Previous
          </button>

          <span className="text-sm text-slate-600">
            Page {page}
          </span>

          <button
            type="button"
            disabled={!result.data.hasMore || page >= 1000}
            onClick={() => setPage(value => value + 1)}
            className="text-sm font-semibold text-[#26469b] disabled:opacity-40"
          >
            Next
          </button>
        </div>
      )}

      <Link
        href="/dashboard/student/campus-bookings"
        className="inline-block text-sm font-bold text-[#26469b]"
      >
        View my campus sessions
      </Link>
    </section>
  );
}
