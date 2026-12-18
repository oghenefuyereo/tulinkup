"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useAuth } from "@/context/AuthContext";

const endpoint =
  "/api/profile/student/community/follows?kind=requests&page=1";

function validCount(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

function NetworkCounts({ accountKey, postStatistic, completedSessionCount }) {
  const [counts, setCounts] = useState(null);

  useEffect(() => {
    const controller = new AbortController();

    async function loadCounts() {
      try {
        const response = await fetch(endpoint, {
          credentials: "same-origin",
          cache: "no-store",
          signal: controller.signal
        });

        const data = await response.json();

        if (controller.signal.aborted) return;

        if (
          response.ok &&
          data.success === true &&
          data.enabled === true &&
          validCount(data.counts?.followers) &&
          validCount(data.counts?.following)
        ) {
          setCounts({
            followers: data.counts.followers,
            following: data.counts.following
          });
        } else {
          setCounts(null);
        }
      } catch {
        if (!controller.signal.aborted) {
          setCounts(null);
        }
      }
    }

    function refresh() {
      void loadCounts();
    }

    refresh();

    window.addEventListener("focus", refresh);

    return () => {
      controller.abort();
      window.removeEventListener("focus", refresh);
    };
  }, [accountKey]);

  return (
    <div className={`mt-6 grid ${postStatistic ? "grid-cols-4" : "grid-cols-3"} divide-x divide-[#e5e9f0] border-y border-[#e5e9f0] py-4`}>
      {[
        { label: "Followers", key: "followers" },
        { label: "Following", key: "following" }
      ].map(item => (
        <div key={item.key} className="px-1 text-center">
          <Link
            href={`/community?view=network&kind=${item.key}`}
            className="block rounded-lg hover:text-[#26469b]"
          >
            <p className="text-2xl font-extrabold">
              {counts?.[item.key] ?? "—"}
            </p>

            <p className="mt-1 text-sm font-semibold">
              {item.label}
            </p>
          </Link>
        </div>
      ))}

      <div className="px-1 text-center">
        <p className="text-2xl font-extrabold">
          {validCount(completedSessionCount) ? completedSessionCount : "—"}
        </p>
        <p className="mt-1 text-sm font-semibold">
          Sessions
        </p>
        <p className="mt-1 text-xs text-[#68758c]">
          Completed sessions
        </p>
      </div>

      {postStatistic}
    </div>
  );
}

export default function CommunityNetworkCounts({ postStatistic = null, completedSessionCount = null } = {}) {
  const { user, loading } = useAuth();

  const accountId = user?.userId ?? user?.id;

  if (
    loading ||
    !["student", "tutor"].includes(user?.role) ||
    accountId == null
  ) {
    return null;
  }

  const accountKey = `${user.role}:${accountId}`;

  return (
    <NetworkCounts
      key={accountKey}
      accountKey={accountKey}
      postStatistic={postStatistic}
      completedSessionCount={completedSessionCount}
    />
  );
}
