"use client";

import Link from "next/link";
import { useEffect } from "react";
import { useAccountMode } from "@/context/useAccountMode";
import { MobileNav } from "./MobileNav";
import { useAuth } from "@/context/AuthContext";
import { Icon } from "./Icons";
import { AccountModeSwitcher } from "./AccountModeSwitcher";
import { ACCOUNT_MODES, isPersonalRole } from "@/lib/accountModes.mjs";
import { canUseMeetings } from "@/lib/meetingsClient";
import { COURSES_ENABLED } from "@/lib/coursesClient";

function Tile({ href, label, description, icon }) {
  return <Link href={href} className="flex min-h-28 items-start gap-3 rounded-2xl border border-[#e3e7ef] bg-white p-4 transition hover:border-[#91a5c9] hover:bg-[#fafbfe] focus-visible:ring-2 focus-visible:ring-[#26469b] sm:p-5">
    <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-[#edf1fa] text-[#173472]"><Icon name={icon} className="h-5 w-5"/></span>
    <span className="min-w-0 flex-1">
      <span className="block font-extrabold text-[#173472]">{label}</span>
      <span className="mt-1 block text-sm leading-5 text-[#566680]">{description}</span>
    </span>
    <Icon name="chevronDown" className="mt-1 h-4 w-4 shrink-0 -rotate-90 text-[#566680]"/>
  </Link>;
}

export default function AccountWorkspace({ mode }) {
  const { user, loading } = useAuth();
  const { select } = useAccountMode(user);
  const canRemember = isPersonalRole(user?.role) && !user?.verificationRequired;
  useEffect(() => {
    if (canRemember) select(mode);
  }, [mode, select, canRemember]);
  const entry = ACCOUNT_MODES.find(item => item.id === mode);
  if (loading && !user) return <div className="page-wrap py-10" role="status">Checking your account…</div>;
  if (!user) return <div className="page-wrap py-10"><Link className="btn-primary" href={"/login?next=/dashboard/workspace/" + mode}>Log in to open your workspace</Link></div>;
  if (!isPersonalRole(user.role)) return <div className="page-wrap py-10"><Link className="btn-primary" href="/dashboard/admin">Open administrator dashboard</Link></div>;
  if (user.verificationRequired) return <div className="page-wrap py-10"><Link className="btn-primary" href="/verify-email">Verify your email</Link></div>;

  const student = user.role === "student";
  const educator = user.role === "tutor";
  const meetings = canUseMeetings(user);
  const tiles = [];
  const add = (href, label, description, icon) => tiles.push({ href, label, description, icon });
  if (mode === "learner") {
    if (COURSES_ENABLED) {
      add("/courses/learning", "My learning", "Resume courses and view progress.", "courses");
      add("/courses", "Discover courses", "Explore available learning opportunities.", "search");
    }
    if (student) {
      add("/dashboard/student", "My tutoring sessions", "View upcoming and completed sessions.", "calendar");
      add("/dashboard/student/group-classes", "My group classes", "Manage your class enrolments.", "book");
      add("/profile", "Learning history", "Open your profile and learning history.", "user");
      add("/tutors", "Find a tutor", "Browse tutors and book a session.", "search");
      add("/group-classes", "Explore group classes", "Discover instructor-led classes.", "calendar");
    } else {
      add("/tutors", "Explore tutors", "Browse educator profiles.", "search");
      add("/group-classes", "Explore group classes", "Browse public class listings.", "calendar");
    }
  }
  if (mode === "educator" && educator) {
    add("/dashboard/tutor", "Teaching overview", "Manage sessions and your teaching activity.", "dashboard");
    add("/dashboard/tutor/verification", "Verification", "Manage educator approval and verification.", "user");
    add("/dashboard/tutor/availability", "Availability", "Set your tutoring schedule.", "calendar");
    if (COURSES_ENABLED) add("/courses", "My courses", "Create and manage your courses.", "courses");
    add("/dashboard/tutor/group-classes", "Group Live Classes", "Manage classes and enrolled learners.", "book");
    add("/profile?view=edit", "Manage educator profile", "Update your teaching information.", "user");
  }
  if (mode === "professional") {
    if (meetings) {
      add("/meetings", "Meetings", "Start or schedule a meeting and view meeting history.", "calendar");
      add("/meetings/settings", "Meeting settings", "Manage conferencing preferences.", "settings");
    }
    if (student) add("/jobs", "Careers", "Browse opportunities, applications and career profile.", "briefcase");
    add("/profile", "Professional profile", "Manage your public profile and network.", "user");
    add("/messages", "Messages", "Continue professional conversations.", "message");
  }
  if (mode !== "professional" && meetings) add("/meetings", "Meetings", "Host or join meetings.", "calendar");
  add("/community", "Community", "Connect and share with your learning network.", "community");
  if (mode !== "professional") add("/profile?view=settings", "Account settings", "Manage your personal account.", "settings");

  return <div className="min-h-screen bg-[#f7f9fd] pb-24 lg:pb-10">
    <main className="page-wrap grid gap-6 py-7 lg:grid-cols-[260px_1fr]">
      <aside className="self-start rounded-2xl border border-[#e3e7ef] bg-white p-3">
        <AccountModeSwitcher user={user} currentMode={mode}/>
      </aside>
      <section className="min-w-0 space-y-5">
        <header>
          <h1 className="text-3xl font-extrabold tracking-tight text-[#173472]">{entry.label} workspace</h1>
          <p className="mt-2 text-[#566680]">Welcome, {user.fullName}. {entry.description}.</p>
        </header>
        {mode === "educator" && student && <section className="rounded-2xl border border-[#e3e7ef] bg-white p-5">
          <h2 className="text-lg font-extrabold text-[#173472]">Educator access required</h2>
          <p className="mt-2 text-sm leading-6 text-[#566680]">Teaching tools require the existing tutor account and verification. Activation on an existing learner account is not available yet. Switching workspaces does not change your account permissions.</p>
        </section>}
        {mode === "learner" && educator && <p className="rounded-xl border border-[#e3e7ef] bg-white p-4 text-sm text-[#566680]">Your existing educator account can enrol in courses. Student-only tutoring bookings, campus services and class enrolments are not yet available to educator accounts.</p>}
        {mode === "professional" && !meetings && <p className="rounded-xl border border-[#e3e7ef] bg-white p-4 text-sm text-[#566680]">Meetings are unavailable for this account or environment. Check your email verification and existing meeting availability.</p>}
        {mode === "professional" && educator && <p className="rounded-xl border border-[#e3e7ef] bg-white p-4 text-sm text-[#566680]">Career applications currently require the existing student account permissions.</p>}
        <div className="grid gap-3 md:grid-cols-2">{tiles.map(tile => <Tile key={tile.href} {...tile}/>)}</div>
      </section>
    </main>
    <MobileNav/>
  </div>;
}
