"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import CommunityStudentAvatar from "../community/CommunityStudentAvatar";

const API =
  "/api/profile/student/community/recommendations";

const FOLLOW_API =
  "/api/profile/student/community/follows";

const reasonLabels = {
  program_mate: "Program mate",
  schoolmate: "Schoolmate",
  alumni: "Alumni",
  other_learner: "Other learner"
};

function RecommendationCard({
  student,
  onFollowed
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function follow() {
    if (busy || !student.canFollow) return;

    setBusy(true);
    setError("");

    try {
      const response = await fetch(FOLLOW_API, {
        method: "POST",
        credentials: "same-origin",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          otherUserId: student.userId,
          action: "request"
        })
      });

      const data = await response.json();

      if (!response.ok || data.success !== true) {
        throw new Error("Follow request failed.");
      }

      onFollowed(student.userId);
      window.dispatchEvent(
        new Event("tulinkup:community-follow-changed")
      );
    } catch {
      setError("Unable to follow. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="py-3">
      <div className="flex items-start gap-3">
        <Link
          href={`/community/${student.userId}`}
          aria-label={`View ${student.displayName}'s profile`}
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#e8eefb] text-xs font-bold text-[#26469b]"
        >
          <CommunityStudentAvatar
            key={student.userId}
            userId={student.userId}
            displayName={student.displayName}
            allowImage={!student.privateAccount}
            size={40}
          />
        </Link>

        <div className="min-w-0 flex-1">
          <Link
            href={`/community/${student.userId}`}
            className="block break-words text-sm font-bold text-[#173472] hover:underline"
          >
            {student.displayName}
          </Link>

          {student.affiliations.map((affiliation, index) => (
            <p
              key={`${affiliation.institutionId}-${index}`}
              className="mt-0.5 break-words text-xs leading-4 text-[#68758c]"
            >
              {[
                affiliation.programName,
                affiliation.institutionName
              ].filter(Boolean).join(" · ")}
            </p>
          ))}

          <p className="mt-1 text-xs text-[#68758c]">
            {reasonLabels[student.recommendationReason]}
          </p>
        </div>

        <button
          type="button"
          disabled={busy || !student.canFollow}
          onClick={follow}
          className="shrink-0 rounded-full border border-[#26469b] px-3 py-1.5 text-xs font-bold text-[#26469b] transition-colors hover:bg-[#e8eefb] disabled:opacity-50"
        >
          {busy
            ? "..."
            : student.incomingStatus === "accepted"
              ? "Follow back"
              : "Follow"}
        </button>
      </div>

      {error && (
        <p
          role="alert"
          className="mt-2 text-xs text-red-600"
        >
          {error}
        </p>
      )}
    </div>
  );
}

export default function PeopleYouMayKnow({
  accountId
}) {
  const [students, setStudents] = useState([]);
  const [status, setStatus] = useState("loading");
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    const controller = new AbortController();

    async function load() {
      try {
        const response = await fetch(API, {
          credentials: "same-origin",
          cache: "no-store",
          signal: controller.signal
        });

        const data = await response.json();

        if (controller.signal.aborted) return;

        if (!response.ok || data.success !== true) {
          throw new Error("Unable to load recommendations.");
        }

        setStudents(
          data.enabled === true &&
          Array.isArray(data.students)
            ? data.students.slice(0, 3)
            : []
        );

        setStatus(
          data.enabled === true
            ? "ready"
            : "disabled"
        );
      } catch {
        if (!controller.signal.aborted) {
          setStudents([]);
          setStatus("error");
        }
      }
    }

    load();

    return () => controller.abort();
  }, [accountId, revision]);

  useEffect(() => {
    function refreshRecommendations() {
      setRevision(current => current + 1);
    }

    window.addEventListener(
      "tulinkup:community-follow-changed",
      refreshRecommendations
    );

    return () => {
      window.removeEventListener(
        "tulinkup:community-follow-changed",
        refreshRecommendations
      );
    };
  }, []);

  function onFollowed(userId) {
    setStudents(current =>
      current.filter(student => student.userId !== userId)
    );

  }

  if (status === "disabled") return null;

  return (
    <div>
      {status === "loading" && (
        <p
          role="status"
          className="py-3 text-xs text-[#68758c]"
        >
          Finding people you may know...
        </p>
      )}

      {status === "error" && (
        <div className="py-3">
          <p className="text-xs text-[#68758c]">
            Recommendations are temporarily unavailable.
          </p>

          <button
            type="button"
            onClick={() =>
              setRevision(current => current + 1)
            }
            className="mt-2 text-xs font-bold text-[#26469b]"
          >
            Try again
          </button>
        </div>
      )}

      {status === "ready" && students.length === 0 && (
        <p className="py-3 text-xs leading-5 text-[#68758c]">
          No new recommendations right now.
          Explore Community to discover other learners.
        </p>
      )}

      <div className="divide-y divide-[#e8edf5]">
        {students.map(student => (
          <RecommendationCard
            key={student.userId}
            student={student}
            onFollowed={onFollowed}
          />
        ))}
      </div>

      <Link
        href="/community"
        className="mt-3 block border-t border-[#e8edf5] pt-3 text-xs font-bold text-[#26469b] hover:underline"
      >
        Discover more people →
      </Link>
    </div>
  );
}
