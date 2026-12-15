"use client";

import { UserAvatar } from "@/components/UserAvatar";

import { useEffect, useRef, useState } from "react";
import { useAuth } from "@/context/AuthContext";
import {
  CommunityPostComposer,
  CommunityPostFeed
} from "./CommunityPosts";
import Link from "next/link";
import { Icon } from "../Icons";
import { TutorCard } from "../TutorCard";
import GroupClassCard from "../GroupClassCard";

// Available learning feed filters.
const filters = [
  "For you",
  "Tutors",
  "Classes",
  "Posts",
  "Questions",
  "Resources",
  "Videos",
];

// Features planned for the educational community.
const communityFeatures = [
  {
    title: "Educational posts",
    description: "Share knowledge and useful learning tips.",
    icon: "book",
  },
  {
    title: "Learning videos",
    description: "Discover educational videos from the community.",
    icon: "courses",
  },
  {
    title: "Student questions",
    description: "Ask questions and learn from other members.",
    icon: "message",
  },
  {
    title: "Learning resources",
    description: "Discover and share helpful study materials.",
    icon: "bookmark",
  },
  {
    title: "Followers and following",
    description: "Follow tutors and students and stay connected with their learning journeys.",
    icon: "user",
  },
  {
    title: "Community discussions",
    description: "Exchange ideas and participate in educational discussions.",
    icon: "message",
  },
  {
    title: "Learning collaboration",
    description: "Connect with other learners and collaborate on educational activities.",
    icon: "dashboard",
  },
];

function SectionHeading({ title, href, linkLabel, icon, actions }) {
  return (
    <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
      <div className="flex items-center gap-2">
        <Icon
          name={icon}
          className="h-5 w-5 text-[#26469b]"
        />

        <h2 className="text-lg font-extrabold text-[#17233d]">
          {title}
        </h2>
      </div>

      {(href || actions) && (
        <div className="flex shrink-0 items-center gap-3">
          {href && (
            <Link
              href={href}
              className="whitespace-nowrap text-sm font-bold text-[#26469b] hover:underline"
            >
              {linkLabel}
            </Link>
          )}
          {actions}
        </div>
      )}
    </div>
  );
}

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

function TutorRecommendationCarousel({
  tutors,
  tutorsError
}) {
  const railRef = useRef(null);

  const [edges, setEdges] = useState({
    previous: false,
    next: false
  });

  const recommended = tutors.slice(0, 3);
  const count = recommended.length;

  useEffect(() => {
    const rail = railRef.current;

    if (!rail) return;

    function updateEdges() {
      const previous = rail.scrollLeft > 3;

      const next =
        rail.scrollLeft + rail.clientWidth <
        rail.scrollWidth - 3;

      setEdges(current => (
        current.previous === previous &&
        current.next === next
          ? current
          : { previous, next }
      ));
    }

    const frame = requestAnimationFrame(updateEdges);

    rail.addEventListener("scroll", updateEdges, {
      passive: true
    });

    window.addEventListener("resize", updateEdges);

    const observer =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(updateEdges)
        : null;

    observer?.observe(rail);

    return () => {
      cancelAnimationFrame(frame);

      observer?.disconnect();

      rail.removeEventListener("scroll", updateEdges);
      window.removeEventListener("resize", updateEdges);
    };
  }, [count, tutorsError]);

  function move(direction) {
    const rail = railRef.current;

    if (!rail || !rail.firstElementChild) return;

    const cardWidth =
      rail.firstElementChild.getBoundingClientRect().width;

    const gap =
      Number.parseFloat(getComputedStyle(rail).columnGap) || 0;

    const reduceMotion =
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    rail.scrollBy({
      left: direction * (cardWidth + gap),
      behavior: reduceMotion ? "auto" : "smooth"
    });
  }

  const arrowClass =
    "grid h-8 w-8 place-items-center rounded-full border border-[#dce3ee] bg-white text-xl font-bold text-[#26469b] hover:bg-[#edf1fa] disabled:opacity-30";

  return (
    <section className="panel min-w-0 overflow-hidden p-4 sm:p-5">
      <SectionHeading
        title="Tutor recommendations"
        href="/tutors"
        linkLabel="View all"
        icon="user"
        actions={
          !tutorsError && (edges.previous || edges.next) ? (
            <div className="hidden items-center gap-1 sm:flex">
              <button
                type="button"
                aria-label="Previous tutor"
                disabled={!edges.previous}
                onClick={() => move(-1)}
                className={arrowClass}
              >
                <span aria-hidden="true">‹</span>
              </button>

              <button
                type="button"
                aria-label="Next tutor"
                disabled={!edges.next}
                onClick={() => move(1)}
                className={arrowClass}
              >
                <span aria-hidden="true">›</span>
              </button>
            </div>
          ) : null
        }
      />

      {tutorsError ? (
        <EmptyState
          message="Unable to load tutors right now."
          href="/tutors"
          label="Browse tutors"
        />
      ) : count === 0 ? (
        <EmptyState
          message="No tutor profiles are currently available."
          href="/tutors"
          label="Find a tutor"
        />
      ) : (
        <div
          ref={railRef}
          role="list"
          aria-label="Recommended tutors"
          tabIndex={0}
          className="flex min-w-0 snap-x snap-mandatory items-stretch gap-2.5 overflow-x-auto overscroll-x-contain pb-2 outline-none focus-visible:ring-2 focus-visible:ring-[#26469b] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:gap-3"
        >
          {recommended.map(tutor => (
            <div
              key={tutor.id ?? tutor.slug}
              role="listitem"
              className="min-w-[128px] max-w-[190px] shrink-0 basis-[44%] snap-start md:basis-[30%]"
            >
              <TutorCard
                tutor={tutor}
                showQuickActions
                compact
              />
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

export function LearningFeed({
  tutors = [],
  classes = [],
  tutorsError = false,
  classesError = false,
}) {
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
    user?.role === "student" &&
    Boolean(accountId);

  const showPosts =
    canUsePosts &&
    (
      ["For you", "Posts", "Questions", "Resources"].includes(activeFilter) ||
      (videoEnabled && activeFilter === "Videos")
    );

  const showTutors =
    activeFilter === "For you" ||
    activeFilter === "Tutors";

  const showClasses =
    activeFilter === "For you" ||
    activeFilter === "Classes";

  const showCommunity =
    activeFilter === "For you" ||
    activeFilter === "Posts" ||
    activeFilter === "Videos";

  const visibleFeatures = communityFeatures.filter((feature) => {
    if (
      videoEnabled &&
      feature.title === "Learning videos"
    ) return false;
    if (
      canUsePosts &&
      feature.title === "Educational posts"
    ) return false;
    if (
      canUsePosts &&
      educationalEnabled &&
      ["Student questions", "Learning resources"].includes(feature.title)
    ) return false;

    if (activeFilter === "Videos") {
      return feature.title === "Learning videos";
    }

    if (activeFilter === "Posts") {
      return feature.title !== "Learning videos";
    }

    return true;
  });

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
            key={String(accountId)}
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
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-[#e7eaf1] pt-4">
          {[
            ["book", "Post"],
            ["courses", "Video"],
            ["message", "Question"],
            ["bookmark", "Resource"],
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
              ? "Community posting is available to eligible students."
              : "Community posting is coming soon."}
        </p>
      </div>

      {/* Functional content filters. */}
      <div
        role="group"
        aria-label="Filter learning feed"
        className="flex flex-wrap gap-2 max-lg:flex-nowrap max-lg:max-w-full max-lg:overflow-x-auto max-lg:[&>button]:shrink-0 max-lg:[&>button]:whitespace-nowrap"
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

      {/* Real upcoming group classes. */}
      {showClasses && (
        <section className="panel p-4 sm:p-5">
          <SectionHeading
            title="Upcoming group classes"
            href="/group-classes"
            linkLabel="View all"
            icon="calendar"
          />

          {classesError ? (
            <EmptyState
              message="Unable to load upcoming classes right now."
              href="/group-classes"
              label="Browse classes"
            />
          ) : classes.length === 0 ? (
            <EmptyState
              message="There are no upcoming group classes at the moment. Check back for new learning opportunities."
              href="/group-classes"
              label="Explore group classes"
            />
          ) : (
            <div className="grid gap-4">
              {classes.slice(0, 3).map((groupClass) => (
                <GroupClassCard
                  key={groupClass.id}
                  groupClass={groupClass}
                />
              ))}
            </div>
          )}
        </section>
      )}

      {/* Compact horizontal tutor recommendations. */}
      {showTutors && (
        <TutorRecommendationCarousel
          tutors={tutors}
          tutorsError={tutorsError}
        />
      )}

      {showPosts && (
        <CommunityPostFeed
          key={`${accountId}:${activeFilter}`}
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
        <EmptyState message="Educational community content is available to eligible students." />
      )}

      {/* Upcoming educational community features. */}
      {showCommunity &&
        visibleFeatures.length > 0 &&
        !(canUsePosts && activeFilter === "Posts") && (
        <section className="panel p-5">
          <SectionHeading
            title="Learning community"
            icon="courses"
          />

          <div className="space-y-3">
            {visibleFeatures.map((feature) => (
              <div
                key={feature.title}
                className="flex items-start gap-3 rounded-xl border border-[#e7eaf1] p-4"
              >
                <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-[#edf1fa]">
                  <Icon
                    name={feature.icon}
                    className="h-5 w-5 text-[#26469b]"
                  />
                </div>

                <div className="min-w-0 flex-1">
                  <h3 className="font-bold text-[#17233d]">
                    {feature.title}
                  </h3>

                  <p className="mt-1 text-sm leading-6 text-[#68758c]">
                    {feature.description}
                  </p>

                  <span className="mt-2 inline-block rounded-full bg-[#f5c518]/15 px-3 py-1 text-xs font-bold text-[#173472]">
                    Coming soon
                  </span>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </section>
  );
}
