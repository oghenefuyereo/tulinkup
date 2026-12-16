"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useAuth } from "@/context/AuthContext";
import ProfileBookingButton from "@/components/meetings/ProfileBookingButton";
import CommunityFollowActions from "./CommunityFollowActions";
import ProfilePosts, {
  PROFILE_POSTS_ENABLED,
  useProfilePostCount
} from "@/components/feed/ProfilePosts";

function MemberProfile({ userId, viewerRole }) {
  const [profile, setProfile] = useState(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);

  const canShowPosts =
    PROFILE_POSTS_ENABLED &&
    ["student", "tutor"].includes(viewerRole) &&
    ["student", "tutor"].includes(profile?.role) &&
    profile?.canViewDetails === true;

  const {
    count: postCount,
    refresh: refreshPostCount
  } = useProfilePostCount(
    userId,
    canShowPosts
  );

  useEffect(() => {
    const controller = new AbortController();

    async function load() {
      try {
        const response = await fetch(
          `/api/profile/student/community/profiles/${encodeURIComponent(userId)}`,
          {
            cache: "no-store",
            signal: controller.signal
          }
        );

        const data = await response.json();

        if (controller.signal.aborted) return;

        if (!response.ok || !data.success || !data.profile) {
          throw new Error(
            data.error || "Community profile unavailable."
          );
        }

        setProfile(data.profile);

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
  }, [userId, revision]);

  function refresh() {
    setProfile(null);
    setLoading(true);
    setError("");
    setRevision(current => current + 1);
  }

  if (loading) {
    return (
      <section role="status" className="panel p-6 text-sm">
        Loading Community profile...
      </section>
    );
  }

  if (error || !profile) {
    return (
      <section className="panel p-6">
        <h1 className="text-xl font-extrabold">
          Profile unavailable
        </h1>

        <p role="alert" className="mt-2 text-sm text-[#68758c]">
          {error || "This Community profile is unavailable."}
        </p>

        <button
          type="button"
          onClick={refresh}
          className="mt-4 text-sm font-bold text-[#26469b]"
        >
          Try again
        </button>
      </section>
    );
  }

  const initials = profile.displayName
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map(word => word[0]?.toUpperCase())
    .join("");

  const firstName =
    profile.displayName.trim().split(/\s+/)[0] || "this learner";

  return (
    <div className="space-y-4">
      <section className="panel p-5 sm:p-6">
        <div className="flex flex-wrap items-start gap-4">
          <div
            aria-hidden="true"
            className="flex h-20 w-20 shrink-0 items-center justify-center rounded-full bg-[#e8eefb] text-2xl font-extrabold text-[#26469b] sm:h-24 sm:w-24"
          >
            {initials || "L"}
          </div>

          <div className="min-w-0 flex-1">
            <h1 className="break-words text-2xl font-extrabold tracking-tight sm:text-3xl">
              {profile.displayName}
            </h1>

            <p className="mt-2 text-sm font-semibold text-[#68758c]">
              {profile.role === "tutor" ? "Tutor" : "Student"}
            </p>

            {profile.affiliations.map(affiliation => (
              <div
                key={affiliation.institutionId}
                className="mt-2 text-sm leading-6 text-[#68758c]"
              >
                <p className="font-semibold">
                  {affiliation.institutionName}
                </p>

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

            {profile.privateAccount && (
              <span className="mt-3 inline-block rounded-full bg-[#f3f5f8] px-3 py-1 text-xs font-semibold text-[#68758c]">
                Private account
              </span>
            )}
          </div>
        </div>

        <ProfileBookingButton userId={userId}/>
        {profile.canViewDetails && profile.counts && (
          <div className={`mt-6 grid ${
              canShowPosts ? "grid-cols-3" : "grid-cols-2"
            } divide-x divide-[#e5e9f0] border-y border-[#e5e9f0] py-4`}>
            <div className="text-center">
              <p className="text-2xl font-extrabold">
                {profile.counts.followers}
              </p>
              <p className="mt-1 text-sm font-semibold">
                Followers
              </p>
            </div>

            <div className="text-center">
              <p className="text-2xl font-extrabold">
                {profile.counts.following}
              </p>
              <p className="mt-1 text-sm font-semibold">
                Following
              </p>
            </div>
            {canShowPosts && (
              <div className="text-center">
                <p className="text-2xl font-extrabold">
                  {postCount ?? "—"}
                </p>

                <p className="mt-1 text-sm font-semibold">
                  Posts
                </p>
              </div>
            )}
          </div>
        )}

        <CommunityFollowActions
          student={profile}
          context="discover"
          showProfileLink={false}
          onChanged={refresh}
        />
      </section>

      {profile.canViewDetails ? (
        <section className="panel space-y-5 p-5 sm:p-6">
          <div>
            <h2 className="text-xl font-extrabold">
              About {firstName}
            </h2>

            <p className="mt-2 whitespace-pre-wrap break-words text-sm leading-6 text-[#68758c]">
              {profile.details?.biography ||
                "No biography shared yet."}
            </p>
          </div>

          {profile.role === "student" && (
            <div>
              <h3 className="text-lg font-bold">
                Learning interests
              </h3>

              <p className="mt-2 whitespace-pre-wrap break-words text-sm leading-6 text-[#68758c]">
                {profile.details?.learningInterests ||
                  "No learning interests shared yet."}
              </p>
            </div>
          )}
        </section>
      ) : (
        <section className="panel p-6 text-center">
          <h2 className="text-lg font-bold">
            {profile.privateAccount
              ? "This account is private"
              : "Profile details unavailable"}
          </h2>

          <p className="mt-2 text-sm leading-6 text-[#68758c]">
            {profile.privateAccount
              ? "Approved followers can view this learner's detailed Community profile."
              : "This learner's detailed profile is not currently shared with you."}
          </p>
        </section>
      )}

      {canShowPosts && (
        <ProfilePosts
          authorId={userId}
          onChanged={refreshPostCount}
        />
      )}
    </div>
  );
}

export default function CommunityProfileContent({ userId }) {
  const { user, loading } = useAuth();

  return (
    <div className="min-w-0 space-y-4 text-[#17233d]">
      <Link
        href="/community"
        className="inline-block text-sm font-bold text-[#26469b]"
      >
        ← Back to Community
      </Link>

      {loading ? (
        <section className="panel p-6">
          Loading Community...
        </section>
      ) : !user ? (
        <section className="panel p-6">
          <h1 className="text-xl font-extrabold">
            Sign in to view this profile
          </h1>

          <Link
            href="/login"
            className="mt-4 inline-block rounded-xl bg-[#26469b] px-5 py-3 text-sm font-bold text-white"
          >
            Sign in
          </Link>
        </section>
      ) : !["student", "tutor"].includes(user.role) ? (
        <section className="panel p-6">
          Community profiles are available to eligible student and tutor accounts.
        </section>
      ) : String(user.userId ?? user.id) === userId ? (
        <section className="panel p-6">
          <Link href="/profile" className="font-bold text-[#26469b]">
            Open your own profile
          </Link>
        </section>
      ) : (
        <MemberProfile
          viewerRole={user.role}
          key={`${user.role}:${user.userId ?? user.id}:${userId}`}
          userId={userId}
        />
      )}
    </div>
  );
}
