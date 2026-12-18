"use client";

import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { Icon } from "../Icons";
import { useAuth } from "@/context/AuthContext";
import PeopleYouMayKnow from "./PeopleYouMayKnow";

// Preserve the existing TuLinkUp subject categories.
const subjectIcons = {
  Mathematics: "∑",
  Programming: "</>",
  English: "Aa",
  Chemistry: "⚗",
  Physics: "Φ",
  Biology: "DNA",
  "Graphic Design": "◇",
};

// Reusable right sidebar section.
function SidebarSection({ title, children, href, label }) {
  return (
    <section className="panel p-4">
      <h2 className="mb-4 text-base font-extrabold text-[#17233d]">
        {title}
      </h2>

      {children}

      {href && (
        <Link
          href={href}
          className="mt-4 flex items-center gap-2 text-sm font-bold text-[#26469b] hover:underline"
        >
          {label}
          <Icon name="arrow" className="h-4 w-4" />
        </Link>
      )}
    </section>
  );
}

// Compact tutor recommendation.
function RecommendedTutor({ tutor }) {
  const name =
    tutor.name || tutor.full_name || "Tutor";

  const imageUrl =
    tutor.image?.url ||
    tutor.profile_image_url ||
    null;

  const initials = name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part.charAt(0).toUpperCase())
    .join("");

  const href = tutor.slug
    ? `/tutors/${encodeURIComponent(tutor.slug)}`
    : "/tutors";

  return (
    <Link
      href={href}
      className="flex items-center gap-3 rounded-xl p-2 transition-colors hover:bg-[#f7f9fd]"
    >
      <div className="relative grid h-12 w-12 shrink-0 place-items-center overflow-hidden rounded-full bg-[#edf1fa]">
        {imageUrl ? (
          <Image
            src={imageUrl}
            alt={`${name}, tutor profile`}
            fill
            sizes="48px"
            className="object-cover object-top"
          />
        ) : (
          <span className="text-sm font-extrabold text-[#26469b]">
            {initials}
          </span>
        )}
      </div>

      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-bold text-[#17233d]">
          {name}
        </p>

        <p className="mt-1 line-clamp-2 text-xs leading-5 text-[#68758c]">
          {tutor.title || "Tutor"}
        </p>
      </div>
    </Link>
  );
}

// Display the signed-in user's upcoming learning sessions.
function UpcomingSessions({ role }) {
  const [state, setState] = useState({
    loading: true,
    error: false,
    sessions: [],
  });

  useEffect(() => {
    const controller = new AbortController();

    async function loadSessions() {
      try {
        const response = await fetch(
          "/api/bookings/upcoming-sessions",
          {
            credentials: "same-origin",
            cache: "no-store",
            signal: controller.signal,
          }
        );

        const data = await response.json();

        if (!response.ok || data.success !== true) {
          throw new Error("Unable to load sessions");
        }

        if (!controller.signal.aborted) {
          setState({
            loading: false,
            error: false,
            sessions: Array.isArray(data.sessions)
              ? data.sessions
              : [],
          });
        }
      } catch {
        if (!controller.signal.aborted) {
          setState({
            loading: false,
            error: true,
            sessions: [],
          });
        }
      }
    }

    loadSessions();

    return () => controller.abort();
  }, []);

  if (state.loading) {
    return (
      <p className="text-sm text-[#68758c]">
        Loading your sessions...
      </p>
    );
  }

  if (state.error) {
    return (
      <p className="text-sm text-[#68758c]">
        Unable to load your upcoming sessions.
      </p>
    );
  }

  if (state.sessions.length === 0) {
    return (
      <p className="text-sm leading-6 text-[#68758c]">
        No upcoming sessions at the moment.
      </p>
    );
  }

  return (
    <div className="space-y-2">
      {state.sessions.map((session) => {
        const isGroup = session.kind === "group";
        const date = new Date(session.startsAt);

        const formattedDate = Number.isFinite(date.getTime())
          ? new Intl.DateTimeFormat("en-CA", {
              weekday: "short",
              month: "short",
              day: "numeric",
              hour: "numeric",
              minute: "2-digit",
              timeZoneName: "short",
            }).format(date)
          : "Schedule unavailable";

        const href = isGroup
          ? `/dashboard/${role}/group-classes`
          : `/dashboard/${role}`;

        return (
          <Link
            key={`${session.kind}:${session.id}`}
            href={href}
            prefetch={false}
            className="flex items-start gap-3 rounded-xl p-2 hover:bg-[#f7f9fd]"
          >
            <div className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-[#edf1fa]">
              <Icon
                name={isGroup ? "calendar" : "user"}
                className="h-5 w-5 text-[#26469b]"
              />
            </div>

            <div className="min-w-0 flex-1">
              <p className="line-clamp-2 text-sm font-bold text-[#17233d]">
                {session.title}
              </p>

              <p className="mt-1 text-xs text-[#68758c]">
                {isGroup ? "Group class" : "One-on-one tutoring"}
              </p>

              {session.live ? (
                <p className="mt-1 text-xs font-bold text-green-700">
                  Live now
                </p>
              ) : (
                <p className="mt-1 text-xs font-semibold text-[#26469b]">
                  {formattedDate}
                </p>
              )}
            </div>
          </Link>
        );
      })}
    </div>
  );
}

// Main right sidebar for the learning feed.
export function FeedRightSidebar({
  tutors = [],
  subjects = [],
  tutorsError = false,
}) {
  const pathname = usePathname() || "/";

  const isSection = (route) =>
    pathname === route ||
    pathname.startsWith(route + "/");

  const isCourses = isSection("/courses");

  const { user, loading: authLoading } = useAuth();

  const recommendationAccountId =
    user?.userId ?? user?.id;

  const canViewSessions =
    !authLoading &&
    ["student", "tutor"].includes(user?.role) &&
    recommendationAccountId != null;

  const showPeopleRecommendations =
    !authLoading &&
    user?.role === "student" &&
    recommendationAccountId != null;

  let sectionOrder = [
    "tutors",
    "connections",
    "subjects",
    "classes",
    "announcements",
  ];

  if (isSection("/tutors")) {
    sectionOrder = [
      "subjects",
      "tutors",
      "classes",
    ];
  } else if (isSection("/group-classes")) {
    sectionOrder = [
      "classes",
      "subjects",
      "tutors",
    ];
  } else if (isCourses) {
    sectionOrder = [
      "announcements",
      "tutors",
      "classes",
    ];
  } else if (isSection("/jobs")) {
    sectionOrder = [
      "jobs",
      "careerTools",
    ];
  } else if (isSection("/profile")) {
    sectionOrder = [
      "tutors",
      "classes",
      "announcements",
    ];
  }

  const sidebarSections = {
    tutors: (
<SidebarSection
        title="Recommended tutors"
        href="/tutors"
        label="View all tutors"
      >
        {tutorsError ? (
          <p className="text-sm text-[#68758c]">
            Unable to load tutors right now.
          </p>
        ) : tutors.length === 0 ? (
          <p className="text-sm text-[#68758c]">
            No tutors are currently available.
          </p>
        ) : (
          <div className="space-y-2">
            {tutors.slice(0, 3).map((tutor) => (
              <RecommendedTutor
                key={tutor.id ?? tutor.slug}
                tutor={tutor}
              />
            ))}
          </div>
        )}
      </SidebarSection>
    ),
    subjects: (
<SidebarSection title="Popular subjects">
        <div id="subjects" className="flex flex-wrap gap-2">
          {subjects.map((subject) => (
            <Link
              key={subject.id ?? subject.name}
              href={`/tutors?subject=${encodeURIComponent(subject.name)}`}
              className="inline-flex items-center gap-2 rounded-full bg-[#edf1fa] px-3 py-2 text-xs font-semibold text-[#26469b] transition-colors hover:bg-[#dbe4f5]"
            >
              <span aria-hidden="true">
                {subjectIcons[subject.name] || "•"}
              </span>

              {subject.name}
            </Link>
          ))}
        </div>
      </SidebarSection>
    ),
    classes: (
      <SidebarSection
        title="Upcoming sessions"
        href={
          canViewSessions
            ? `/dashboard/${user.role}`
            : !authLoading && !user
              ? "/login"
              : undefined
        }
        label={canViewSessions ? "View my sessions" : "Sign in"}
      >
        {authLoading ? (
          <p className="text-sm text-[#68758c]">
            Loading your sessions...
          </p>
        ) : canViewSessions ? (
          <UpcomingSessions
            key={`${user.role}:${recommendationAccountId}:${pathname}`}
            role={user.role}
          />
        ) : (
          <p className="text-sm text-[#68758c]">
            {user
              ? "Available to students and tutors."
              : "Sign in to view your upcoming sessions."}
          </p>
        )}
      </SidebarSection>
    ),
    announcements: (
<SidebarSection title={isCourses ? "Course announcements" : "Platform announcements"}>
        <Link
          href="/courses"
          className="block rounded-xl border border-[#f5c518]/30 bg-[#f5c518]/10 p-4 transition-colors hover:bg-[#f5c518]/20"
        >
          <div className="flex items-center gap-2">
            <Icon
              name="courses"
              className="h-5 w-5 text-[#26469b]"
            />

            <h3 className="text-sm font-extrabold text-[#173472]">
              {process.env.NEXT_PUBLIC_COURSES_ENABLED === "true" ? "Courses" : "Courses are coming soon!"}
            </h3>
          </div>

          <p className="mt-2 text-xs leading-5 text-[#68758c]">
            {process.env.NEXT_PUBLIC_COURSES_ENABLED === "true" ? "Explore free self-paced courses and pick up where you left off in My learning." : "Structured courses, video lessons and self-paced learning are coming to TuLinkUp."}
          </p>

          <span className="mt-3 inline-block text-xs font-bold text-[#26469b]">
            Learn more
          </span>
        </Link>
      </SidebarSection>
    ),
    connections: showPeopleRecommendations ? (
      <SidebarSection title="People you may know">
        <PeopleYouMayKnow
          key={String(recommendationAccountId)}
          accountId={String(recommendationAccountId)}
        />
      </SidebarSection>
    ) : null,
    careerTools: user?.role === "student" ? (
      <SidebarSection title="Your career">
        <div className="space-y-3 text-sm font-semibold text-[#26469b]">
          <Link className="block hover:underline" href="/jobs?tab=saved">Saved jobs</Link>
          <Link className="block hover:underline" href="/jobs?tab=applications">My applications</Link>
          <Link className="block hover:underline" href="/jobs?tab=interviews">Upcoming interviews</Link>
          <Link className="block hover:underline" href="/jobs?tab=alerts">Job alerts</Link>
          <Link className="block hover:underline" href="/jobs?tab=profile">Career profile</Link>
        </div>
      </SidebarSection>
    ) : null,
    jobs: (
<SidebarSection title="Career announcements">
        <Link
          href="/jobs"
          className="block rounded-xl border border-[#f5c518]/30 bg-[#f5c518]/10 p-4 transition-colors hover:bg-[#f5c518]/20"
        >
          <div className="flex items-center gap-2">
            <Icon
              name="briefcase"
              className="h-5 w-5 text-[#26469b]"
            />

            <h3 className="text-sm font-extrabold text-[#173472]">
              Explore TuLinkUp Jobs
            </h3>
          </div>

          <p className="mt-2 text-xs leading-5 text-[#68758c]">
            Find jobs, internships and co-op opportunities from schools and approved employers.
          </p>

          <span className="mt-3 inline-block text-xs font-bold text-[#26469b]">
            Learn more
          </span>
        </Link>
      </SidebarSection>
    ),
  };

  return (
    <aside
      aria-label={isSection("/jobs") ? "Career resources" : "Learning recommendations"}
      className="hidden min-w-0 space-y-4 xl:sticky xl:top-24 xl:block xl:self-start xl:max-h-[calc(100dvh-7rem)] xl:overflow-y-auto"
    >
      {sectionOrder.map((key) => (
        <div key={key}>{sidebarSections[key]}</div>
      ))}

      {/* Compact legal and company information. */}
      <div className="px-2 pb-4 text-xs leading-6 text-[#68758c]">
        <nav
          aria-label="Footer links"
          className="flex flex-wrap gap-x-3 gap-y-1"
        >
          <Link href="/about" className="hover:underline">
            About
          </Link>

          <Link href="/terms" className="hover:underline">
            Terms of Service
          </Link>

          <Link href="/privacy" className="hover:underline">
            Privacy Policy
          </Link>
        </nav>

        <p className="mt-3">
          © 2026 Inovenatic Group.
        </p>

        <p>All rights reserved.</p>
      </div>
    </aside>
  );
}
