"use client";

import { useCallback, useEffect, useState } from "react";
import { useAuth } from "@/context/AuthContext";
import CommunityFollowActions from "./CommunityFollowActions";

function validCount(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

export default function TutorCommunityProfile({
  userId,
  postStatistic = null,
  completedSessionCount = null
}) {
  const { user, loading } = useAuth();
  const viewerId = user?.userId ?? user?.id;

  if (
    loading ||
    user?.verificationRequired ||
    !["student", "tutor"].includes(user?.role) ||
    viewerId == null ||
    userId == null ||
    String(viewerId) === String(userId)
  ) {
    return (
      <div className="mt-6">
        <TutorCommunityStatistics
          postStatistic={postStatistic}
          completedSessionCount={completedSessionCount}
        />
      </div>
    );
  }

  return (
    <TutorCommunityProfileContent
      key={`${user.role}:${viewerId}:${userId}`}
      userId={userId}
      postStatistic={postStatistic}
      completedSessionCount={completedSessionCount}
    />
  );
}

function TutorCommunityProfileContent({
  userId,
  postStatistic = null,
  completedSessionCount = null
}) {
  const { user, loading: authLoading } = useAuth();

  const [profile, setProfile] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);

  const viewerId = user?.userId ?? user?.id;

  const eligibleViewer =
    !authLoading &&
    ["student", "tutor"].includes(user?.role) &&
    viewerId != null &&
    userId != null &&
    String(viewerId) !== String(userId);

  const refresh = useCallback(() => {
    setRevision(value => value + 1);
  }, []);

  useEffect(() => {
    function handleChange() {
      refresh();
    }

    window.addEventListener(
      "tulinkup:community-follow-changed",
      handleChange
    );

    window.addEventListener("focus", handleChange);

    return () => {
      window.removeEventListener(
        "tulinkup:community-follow-changed",
        handleChange
      );
      window.removeEventListener("focus", handleChange);
    };
  }, [refresh]);

  useEffect(() => {
    if (!eligibleViewer) {
      return;
    }

    const controller = new AbortController();

    async function loadProfile() {
      setLoading(true);
      setError("");

      try {
        const response = await fetch(
          `/api/profile/student/community/profiles/${encodeURIComponent(userId)}`,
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
          !data.profile ||
          String(data.profile.userId) !== String(userId) ||
          data.profile.role !== "tutor" ||
          !["none", "pending", "accepted"].includes(
            data.profile.incomingStatus
          ) ||
          !["none", "pending", "accepted"].includes(
            data.profile.outgoingStatus
          ) ||
          typeof data.profile.canFollow !== "boolean" ||
          typeof data.profile.canAccept !== "boolean"
        ) {
          throw new Error(
            data.error || "Unable to load tutor community profile."
          );
        }

        if (!controller.signal.aborted) {
          setProfile(data.profile);
        }
      } catch (err) {
        if (!controller.signal.aborted) {
          setProfile(null);
          setError(err.message || "Community profile unavailable.");
        }
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      }
    }

    loadProfile();

    return () => controller.abort();
  }, [userId, eligibleViewer, revision]);

  if (!eligibleViewer) return null;

  const counts = profile?.canViewDetails
    ? profile.counts
    : null;

  const followers = validCount(counts?.followers)
    ? counts.followers
    : "—";

  const following = validCount(counts?.following)
    ? counts.following
    : "—";

  return (
    <div className="mt-6 space-y-3">
      <TutorCommunityStatistics
        followers={followers}
        following={following}
        postStatistic={postStatistic}
        completedSessionCount={completedSessionCount}
      />

      {loading && (
        <p role="status" className="text-sm text-[#68758c]">
          Loading follow status...
        </p>
      )}

      {!loading && profile && (
        <CommunityFollowActions
          student={profile}
          context="discover"
          showProfileLink={false}
          showMessageButton={true}
        />
      )}

      {!loading && error && (
        <p role="alert" className="text-sm text-red-700">
          {error}
        </p>
      )}
    </div>
  );
}


function TutorCommunityStatistics({
  followers = "—",
  following = "—",
  postStatistic = null,
  completedSessionCount = null
}) {
  return (
    <div className={`grid ${
        postStatistic ? "grid-cols-4" : "grid-cols-3"
      } divide-x divide-[#e5e9f0] border-y border-[#e5e9f0] py-4`}>

        <div className="px-1 text-center">
          <p className="text-2xl font-extrabold">
            {followers}
          </p>
          <p className="mt-1 text-sm font-semibold">
            Followers
          </p>
        </div>

        <div className="px-1 text-center">
          <p className="text-2xl font-extrabold">
            {following}
          </p>
          <p className="mt-1 text-sm font-semibold">
            Following
          </p>
        </div>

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
