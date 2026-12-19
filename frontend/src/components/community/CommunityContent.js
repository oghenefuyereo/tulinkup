"use client";
import RepostFeed from "../feed/RepostFeed";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useAuth } from "@/context/AuthContext";
import CommunityNetwork from "./CommunityNetwork";
import CommunityFollowActions from "./CommunityFollowActions";

const filters = [
  { value: "all", label: "For you" },
  { value: "campus", label: "My campus" },
  { value: "program", label: "Program mates" },
  { value: "alumni", label: "Alumni" },
  { value: "learners", label: "Other learners" }
];

const emptyMessages = {
  all: "No discoverable students match your search.",
  campus: "No schoolmates match your search.",
  program: "No program mates match your search.",
  alumni: "No alumni match your search.",
  learners: "No other learners match your search."
};

function StudentCard({ student, onChanged }) {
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
        className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-[#e8eefb] text-lg font-bold text-[#26469b]"
      >
        {initials || "S"}
      </div>

      <div className="min-w-0 flex-1">
        <h3 className="break-words text-base font-bold text-[#17233d]">
          <Link
            href={`/community/${student.userId}`}
            className="hover:text-[#26469b] hover:underline"
          >
            {student.displayName}
          </Link>
        </h3>

        {student.affiliations.length === 0 && (
          <p className="mt-1 text-sm text-[#68758c]">
            Learner
          </p>
        )}

        {student.affiliations.map(affiliation => (
          <div
            key={affiliation.institutionId}
            className="mt-1 text-sm leading-6 text-[#68758c]"
          >
            <p>{affiliation.institutionName}</p>

            <p>
              {affiliation.programName
                ? `${affiliation.programName} · `
                : ""}
              {affiliation.affiliationType === "alumni"
                ? "Alumni"
                : "Student"}
            </p>
          </div>
        ))}

        <div className="mt-3 flex flex-wrap gap-2">
          {student.sameProgram ? (
            <span className="rounded-full bg-[#e8eefb] px-3 py-1 text-xs font-semibold text-[#26469b]">
              Program mate
            </span>
          ) : student.sameCampus ? (
            <span className="rounded-full bg-[#e8eefb] px-3 py-1 text-xs font-semibold text-[#26469b]">
              Schoolmate
            </span>
          ) : null}

          {student.privateAccount && (
            <span className="rounded-full bg-[#f3f5f8] px-3 py-1 text-xs font-semibold text-[#68758c]">
              Private account
            </span>
          )}
        </div>

        <CommunityFollowActions
          student={student}
          context="discover"
          onChanged={onChanged}
        />
      </div>
    </article>
  );
}

function CommunityDirectory() {
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState({
    filter: "all",
    q: "",
    page: 1,
    revision: 0
  });

  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();

    async function load() {
      try {
        const params = new URLSearchParams({
          filter: query.filter,
          q: query.q,
          page: String(query.page)
        });

        const response = await fetch(
          `/api/profile/student/community/discover?${params}`,
          {
            cache: "no-store",
            signal: controller.signal
          }
        );

        const data = await response.json();

        if (controller.signal.aborted) return;

        if (!response.ok || !data.success) {
          throw new Error(
            response.status === 429
              ? "Too many searches. Please try again shortly."
              : "Unable to discover students."
          );
        }

        setResult(data);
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

  useEffect(() => {
    function refreshDirectory() {
      setLoading(true);
      setError("");
      setResult(null);

      setQuery(current => ({
        ...current,
        revision: current.revision + 1
      }));
    }

    window.addEventListener(
      "tulinkup:community-follow-changed",
      refreshDirectory
    );

    return () => {
      window.removeEventListener(
        "tulinkup:community-follow-changed",
        refreshDirectory
      );
    };
  }, []);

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
        <h2 className="text-xl font-extrabold">
          Community is not available
        </h2>
        <p className="mt-2 text-sm text-[#68758c]">
          Please check back later.
        </p>
      </section>
    );
  }

  return (
    <>
      <section className="panel space-y-4 p-5 sm:p-6">
        <form
          className="flex flex-col gap-2 sm:flex-row"
          onSubmit={event => {
            event.preventDefault();

            changeQuery({
              q: search.trim(),
              page: 1
            });
          }}
        >
          <label
            htmlFor="community-search"
            className="sr-only"
          >
            Search Community
          </label>

          <input
            id="community-search"
            type="search"
            value={search}
            onChange={event => setSearch(event.target.value)}
            maxLength={100}
            placeholder="Search students, institutions or programs"
            className="min-w-0 flex-1 rounded-xl border border-[#dce3ee] bg-[#f7f9fd] px-4 py-3 text-sm"
          />

          <button
            type="submit"
            disabled={loading}
            className="rounded-xl bg-[#26469b] px-5 py-3 text-sm font-bold text-white disabled:opacity-50"
          >
            Search
          </button>
        </form>

        <div
          aria-label="Community discovery filters"
          className="flex flex-wrap gap-2"
        >
          {filters.map(filter => (
            <button
              key={filter.value}
              type="button"
              disabled={loading}
              aria-pressed={query.filter === filter.value}
              onClick={() => {
                if (query.filter !== filter.value) {
                  changeQuery({
                    filter: filter.value,
                    page: 1
                  });
                }
              }}
              className={`rounded-full border px-4 py-2 text-sm font-semibold ${
                query.filter === filter.value
                  ? "border-[#26469b] bg-[#26469b] text-white"
                  : "border-[#e3e7ef] bg-white text-[#52617b]"
              } disabled:opacity-60`}
            >
              {filter.label}
            </button>
          ))}
        </div>
      </section>

      {loading && (
        <section
          role="status"
          className="panel p-6 text-sm text-[#68758c]"
        >
          Discovering students...
        </section>
      )}

      {error && (
        <section role="alert" className="panel p-6">
          <p className="text-sm text-red-700">{error}</p>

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
          {result.students.length === 0 ? (
            <div className="panel p-6">
              <h2 className="text-lg font-bold">
                No results yet
              </h2>

              <p className="mt-2 text-sm text-[#68758c]">
                {emptyMessages[query.filter]}
                Try another search or filter.
              </p>
            </div>
          ) : (
            result.students.map(student => (
              <StudentCard
                key={student.userId}
                student={student}
                onChanged={() => changeQuery({})}
              />
            ))
          )}

          {(query.page > 1 || result.hasMore) && (
            <div className="flex items-center justify-between gap-3">
              <button
                type="button"
                disabled={query.page <= 1}
                onClick={() =>
                  changeQuery({ page: query.page - 1 })
                }
                className="rounded-xl border px-4 py-2 text-sm font-semibold disabled:opacity-40"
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
                className="rounded-xl border px-4 py-2 text-sm font-semibold disabled:opacity-40"
              >
                Next
              </button>
            </div>
          )}
        </section>
      )}
    </>
  );
}

function CommunityWorkspace({ initialView, initialKind, role }) {
  const canDiscover = role === "student";
  const [view, setView] = useState(
    canDiscover ? initialView : "network"
  );

  return (
    <div className="space-y-4">
      <nav
        aria-label="Community sections"
        className="panel flex flex-wrap gap-2 p-3"
      >
        {[
          ...(canDiscover
            ? [{ value: "discover", label: "Discover" }]
            : []),
          { value: "network", label: "My network" },
          ...(process.env.NEXT_PUBLIC_COMMUNITY_POSTS_ENABLED==="true"?[{value:"reposts",label:"Reposts"}]:[])
        ].map(item => (
          <button
            key={item.value}
            type="button"
            aria-pressed={view === item.value}
            onClick={() => setView(item.value)}
            className={`rounded-xl px-4 py-2 text-sm font-bold ${
              view === item.value
                ? "bg-[#edf1fa] text-[#26469b]"
                : "text-[#52617b] hover:bg-[#f5f7fb]"
            }`}
          >
            {item.label}
          </button>
        ))}
      </nav>

      {canDiscover && view === "discover"
        ? <CommunityDirectory />
        : view==="reposts"?<RepostFeed/>:<CommunityNetwork initialKind={initialKind} />}
    </div>
  );
}

export default function CommunityContent({
  initialView = "discover",
  initialKind = "requests"
}) {
  const { user, loading } = useAuth();

  return (
    <div className="min-w-0 space-y-4 text-[#17233d]">
      <header className="panel p-5 sm:p-6">
        <h1 className="text-2xl font-extrabold">
          Community
        </h1>

        <p className="mt-2 text-sm leading-6 text-[#68758c]">
          {user?.role === "tutor"
            ? "Connect with students and fellow tutors. Manage your learning network."
            : "Discover students, schoolmates, program mates and alumni."}
        </p>

        {["student", "tutor"].includes(user?.role) && (
          <Link
            href="/profile?view=settings"
            className="mt-4 inline-block text-sm font-bold text-[#26469b]"
          >
            Community privacy settings
          </Link>
        )}
      </header>

      {loading ? (
        <section role="status" className="panel p-6">
          Loading Community...
        </section>
      ) : !user ? (
        <section className="panel p-6">
          <h2 className="text-lg font-bold">
            Join your learning community
          </h2>

          <p className="mt-2 text-sm text-[#68758c]">
            Sign in to discover students and alumni.
          </p>

          <Link
            href="/login"
            className="mt-4 inline-block rounded-xl bg-[#26469b] px-5 py-3 text-sm font-bold text-white"
          >
            Sign in
          </Link>
        </section>
      ) : !["student", "tutor"].includes(user.role) ? (
        <section className="panel p-6 text-sm">
          Community is available to eligible student and tutor accounts.
        </section>
      ) : (
        <CommunityWorkspace
          role={user.role}
          initialView={initialView}
          initialKind={initialKind}
          key={String(
          `${user.role}:${user.userId ?? user.id ?? ""}`
        )} />
      )}
    </div>
  );
}
