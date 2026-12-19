"use client";

import RepostFeed from "./RepostFeed";
import { UserAvatar } from "@/components/UserAvatar";

import { useState } from "react";
import { useAuth } from "@/context/AuthContext";
import {
  CommunityPostComposer,
  CommunityPostFeed
} from "./CommunityPosts";
import Link from "next/link";
import { Icon } from "../Icons";

// Available learning feed filters.
const filters = [
  "For you",
  "Posts",
  "Questions",
  "Resources",
  "Videos",
  "Reposts",
];

function EmptyState({ message, href, label }) {
  return (
    <div className="rounded-xl bg-[#f7f9fd] p-6 text-center">
      <p className="text-sm leading-6 text-[#68758c]">
        {message}
      </p>

      {href && (
        <Link
          href={href}
          className="mt-3 inline-block text-sm font-bold text-[#26469b] hover:underline"
        >
          {label}
        </Link>
      )}
    </div>
  );
}

export function LearningFeed() {
  const [activeFilter, setActiveFilter] = useState("For you");
  const [postRevision, setPostRevision] = useState(0);
  const { user, loading: authLoading } = useAuth();

  const accountId = user?.userId ?? user?.id;

  const postsEnabled =
    process.env.NEXT_PUBLIC_COMMUNITY_POSTS_ENABLED === "true";

  const educationalEnabled =
    postsEnabled &&
    process.env.NEXT_PUBLIC_COMMUNITY_INTERACTIONS_ENABLED === "true" &&
    process.env.NEXT_PUBLIC_COMMUNITY_EDUCATIONAL_CONTENT_ENABLED === "true";

  const videoEnabled =
    educationalEnabled &&
    process.env.NEXT_PUBLIC_COMMUNITY_VIDEOS_ENABLED === "true";

  const availableFilters = filters.filter(filter =>
    educationalEnabled || !["Questions", "Resources"].includes(filter)
  );

  const canUsePosts =
    postsEnabled &&
    !authLoading &&
    ["student", "tutor"].includes(user?.role) &&
    !user?.verificationRequired &&
    Boolean(accountId);

  const showPosts =
    canUsePosts &&
    (
      ["For you", "Posts", "Questions", "Resources"].includes(activeFilter) ||
      (videoEnabled && activeFilter === "Videos")
    );

  return (
    <section
      aria-label="Learning feed"
      className="min-w-0 space-y-5"
    >
      {/* Learning feed introduction and future composer. */}
      <div className="panel p-5">
        <h1 className="text-2xl font-extrabold text-[#17233d]">
          Learning Feed
        </h1>

        <p className="mt-2 text-sm leading-6 text-[#68758c]">
          Learn. Practice. Build. Connect. Grow.
        </p>

        {canUsePosts ? (
          <CommunityPostComposer
            key={`${user.role}:${accountId}`}
            educationalEnabled={educationalEnabled}
            videoEnabled={videoEnabled}
            onCreated={type => {
              setPostRevision(value => value + 1);
              setActiveFilter(
                type === "question" ? "Questions" :
                type === "resource" ? "Resources" :
                type === "video" ? "Videos" : "Posts"
              );
            }}
          />
        ) : (
        <div className="mt-5 flex items-center gap-3">
          <UserAvatar size={44} />

          <button
            type="button"
            disabled
            className="min-w-0 flex-1 cursor-not-allowed rounded-full border border-[#dce3ee] bg-[#f7f9fd] px-4 py-3 text-left text-sm text-[#68758c]"
          >
            Share something educational...
          </button>
        </div>

        )}

        {!canUsePosts && (
        <div className="composer-preview mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-[#e7eaf1] pt-4">
          {[
            ["book", "Post"],
            ["courses", "Video"],
            ["message", "Question"],
            ["bookmark", "Resources"],
          ].map(([icon, label]) => (
            <span
              key={label}
              className="flex items-center gap-2 text-xs font-semibold text-[#68758c]"
            >
              <Icon
                name={icon}
                className="h-5 w-5 text-[#26469b]"
              />
              {label}
            </span>
          ))}
        </div>

        )}

        <p className="mt-4 text-xs font-medium text-[#68758c]">
          {canUsePosts
            ? educationalEnabled
              ? videoEnabled
                ? "Share knowledge, videos, questions and learning resources."
                : "Share posts, ask questions and recommend learning resources. Video is coming soon."
              : "Text posts are available. Video, questions and resources are coming soon."
            : postsEnabled
              ? "Community posting is available to eligible students and tutors."
              : "Community posting is coming soon."}
        </p>
      </div>

      {/* Functional content filters. */}
      <div
        role="group"
        aria-label="Filter learning feed"
        className="flex flex-wrap gap-2 max-lg:gap-1"
      >
        {availableFilters.map((filter) => (
          <button
            key={filter}
            type="button"
            aria-pressed={activeFilter === filter}
            onClick={() => setActiveFilter(filter)}
            className={`rounded-full border px-4 py-2 text-sm font-bold transition-colors ${
              activeFilter === filter
                ? "border-[#26469b] bg-[#26469b] text-white"
                : "border-[#dce3ee] bg-white text-[#68758c] hover:border-[#26469b] hover:text-[#26469b]"
            }`}
          >
            {filter}
          </button>
        ))}
      </div>

      {canUsePosts&&activeFilter==="For you"&&<RepostFeed key={String(accountId)+":recent"} compact onSeeAll={()=>setActiveFilter("Reposts")}/>}
      {canUsePosts&&activeFilter==="Reposts"&&<RepostFeed key={String(accountId)}/>}
      {showPosts && (
        <CommunityPostFeed
          key={`${user.role}:${accountId}:${activeFilter}`}
          revision={postRevision}
          educationalEnabled={educationalEnabled}
          videoEnabled={videoEnabled}
          postType={
            activeFilter === "Questions" ? "question" :
            activeFilter === "Resources" ? "resource" :
            activeFilter === "Videos" && videoEnabled ? "video" :
            activeFilter === "Posts" ? "text" : null
          }
        />
      )}

      {!canUsePosts && (
        ["Questions", "Resources"].includes(activeFilter) ||
        (videoEnabled && activeFilter === "Videos")
      ) && (
        <EmptyState message="Educational community content is available to eligible students and tutors." />
      )}

    </section>
  );
}
