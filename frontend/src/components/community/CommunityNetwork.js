"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import CommunityFollowActions from "./CommunityFollowActions";

const sections = [
  {
    key: "requests",
    label: "Requests",
    empty: "No incoming follow requests."
  },
  {
    key: "sent",
    label: "Sent",
    empty: "No pending outgoing follow requests."
  },
  {
    key: "followers",
    label: "Followers",
    empty: "You do not have any approved followers yet."
  },
  {
    key: "following",
    label: "Following",
    empty: "You are not following anyone yet."
  }
];

function NetworkMember({ student, kind, onChanged }) {
  const initials = student.displayName
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map(word => word[0]?.toUpperCase())
    .join("");

  return (
    <article className="flex min-w-0 items-start gap-4 rounded-2xl border border-[#e3e7ef] bg-white p-4 sm:p-5">
      <div
        aria-hidden="true"
        className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-[#e8eefb] font-bold text-[#26469b]"
      >
        {initials || "L"}
      </div>

      <div className="min-w-0 flex-1">
        <h3 className="break-words text-base font-bold">
          <Link
            href={`/community/${student.userId}`}
            className="hover:text-[#26469b] hover:underline"
          >
            {student.displayName}
          </Link>
        </h3>

        <p className="mt-1 text-xs font-semibold text-[#52617b]">
          {student.role === "tutor" ? "Tutor" : "Student"}
        </p>

        {student.privateAccount && (
          <p className="mt-1 text-xs text-[#68758c]">
            Private account
          </p>
        )}

        <CommunityFollowActions
          student={student}
          context={kind}
          onChanged={onChanged}
        />
      </div>
    </article>
  );
}

export default function CommunityNetwork({
  initialKind = "requests"
}) {
  const [query, setQuery] = useState({
    kind: initialKind,
    page: 1,
    revision: 0
  });

  const [result, setResult] = useState(null);
  const [counts, setCounts] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();

    async function load() {
      try {
        const params = new URLSearchParams({
          kind: query.kind,
          page: String(query.page)
        });

        const response = await fetch(
          `/api/profile/student/community/follows?${params}`,
          {
            cache: "no-store",
            signal: controller.signal
          }
        );

        const data = await response.json();

        if (controller.signal.aborted) return;

        if (!response.ok || data.success !== true) {
          throw new Error(
            data.error || "Unable to load your Community network."
          );
        }

        setResult(data);

        if (data.enabled) {
          setCounts(data.counts);
        }

      } catch (err) {
        if (!controller.signal.aborted) {
          setError(err.message);
        }
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      }
    }

    load();

    return () => controller.abort();
  }, [query]);

  function changeQuery(changes) {
    setLoading(true);
    setError("");
    setResult(null);

    setQuery(current => ({
      ...current,
      ...changes,
      revision: current.revision + 1
    }));
  }

  if (result?.enabled === false) {
    return (
      <section className="panel p-6">
        Community is currently unavailable.
      </section>
    );
  }

  return (
    <div className="space-y-4">
      <section className="panel p-5 sm:p-6">
        <h2 className="text-xl font-extrabold">
          My network
        </h2>

        <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
          {sections.map(section => (
            <button
              key={section.key}
              type="button"
              disabled={loading}
              aria-pressed={query.kind === section.key}
              onClick={() => {
                if (section.key !== query.kind) {
                  changeQuery({
                    kind: section.key,
                    page: 1
                  });
                }
              }}
              className={`rounded-xl border p-3 text-left ${
                query.kind === section.key
                  ? "border-[#26469b] bg-[#edf1fa]"
                  : "border-[#e3e7ef] bg-white"
              }`}
            >
              <span className="block text-xl font-extrabold text-[#26469b]">
                {counts ? counts[section.key] : "—"}
              </span>
              <span className="text-xs font-semibold text-[#52617b]">
                {section.label}
              </span>
            </button>
          ))}
        </div>
      </section>

      {loading && (
        <section role="status" className="panel p-6 text-sm">
          Loading your network...
        </section>
      )}

      {error && (
        <section className="panel p-6">
          <p role="alert" className="text-sm text-red-700">
            {error}
          </p>

          <button
            type="button"
            onClick={() => changeQuery({})}
            className="mt-3 text-sm font-bold text-[#26469b]"
          >
            Try again
          </button>
        </section>
      )}

      {!loading && !error && result?.enabled && (
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-extrabold">
              {sections.find(
                section => section.key === query.kind
              )?.label}
            </h2>

            <button
              type="button"
              onClick={() => changeQuery({})}
              className="text-sm font-bold text-[#26469b]"
            >
              Refresh
            </button>
          </div>

          {result.students.length === 0 ? (
            <div className="panel p-6 text-sm text-[#68758c]">
              {sections.find(
                section => section.key === query.kind
              )?.empty}
            </div>
          ) : (
            result.students.map(student => (
              <NetworkMember
                key={student.userId}
                student={student}
                kind={query.kind}
                onChanged={action => {
                  changeQuery(
                    action === "accept"
                      ? { kind: "followers", page: 1 }
                      : {}
                  );
                }}
              />
            ))
          )}

          {(query.page > 1 || result.hasMore) && (
            <div className="flex items-center justify-between">
              <button
                type="button"
                disabled={query.page <= 1}
                onClick={() =>
                  changeQuery({ page: query.page - 1 })
                }
                className="rounded-xl border px-4 py-2 text-sm disabled:opacity-40"
              >
                Previous
              </button>

              <span className="text-sm text-[#68758c]">
                Page {query.page}
              </span>

              <button
                type="button"
                disabled={!result.hasMore || query.page >= 1000}
                onClick={() =>
                  changeQuery({ page: query.page + 1 })
                }
                className="rounded-xl border px-4 py-2 text-sm disabled:opacity-40"
              >
                Next
              </button>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
