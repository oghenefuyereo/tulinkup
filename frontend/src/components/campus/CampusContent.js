"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useAuth } from "@/context/AuthContext";
import { Icon } from "@/components/Icons";
import CampusVolunteerDirectory from "./CampusVolunteerDirectory";

const campusMembershipEnabled =
  process.env.NEXT_PUBLIC_CAMPUS_MEMBERSHIP_ENABLED === "true";

function CampusJoinLink({ className }) {
  if (!campusMembershipEnabled) {
    return (
      <button
        type="button"
        disabled
        className={className}
        title="Campus membership is coming soon"
      >
        Join your campus
      </button>
    );
  }

  return (
    <Link href="/campus/join" className={className}>
      Join your campus
    </Link>
  );
}

const campusVolunteerEnabled =
  process.env.NEXT_PUBLIC_CAMPUS_VOLUNTEER_ENABLED === "true";

// Independent volunteer tutoring and institutional tutoring.
const programs = [
  {
    title: "Volunteer Peer Tutoring",
    icon: "user",
    description:
      "Share your knowledge, gain volunteer experience and help fellow students succeed.",
    detail: "Independent, unpaid peer tutoring facilitated by TuLinkUp. No institutional partnership required.",
    volunteer: true,
    action: "Join as a Volunteer",
    variant: "secondary",
  },
  {
    title: "Institution-Sponsored Peer Tutoring",
    icon: "courses",
    description:
      "Apply for paid peer tutoring opportunities offered and funded by your institution.",
    detail: "Compensation is determined by your institution.",
    action: "Apply Now",
    variant: "primary",
  },
];


// Explain the institution-controlled application process.
const applicationSteps = [
  {
    title: "Verify your school email",
    description:
      "Confirm your affiliation with your college or university.",
  },
  {
    title: "Choose a completed course",
    description:
      "Apply to tutor a course you have successfully completed.",
  },
  {
    title: "Meet academic requirements",
    description:
      "Your institution determines the required grades, qualifications and eligibility.",
  },
  {
    title: "Institutional review",
    description:
      "Your institution reviews your application and available tutoring positions.",
  },
  {
    title: "Approval or waitlist",
    description:
      "Qualified applicants may be waitlisted when all tutoring positions are filled.",
  },
];

// Display a reusable section heading.
function SectionHeading({ title, description }) {
  return (
    <div className="mb-5">
      <h2 className="text-xl font-extrabold text-[#173472]">
        {title}
      </h2>

      {description && (
        <p className="mt-2 text-sm leading-6 text-[#68758c]">
          {description}
        </p>
      )}
    </div>
  );
}

// Display an individual tutoring program.
function ProgramCard({ program, manageVolunteer = false }) {

  return (
    <article className="flex h-full flex-col rounded-2xl border border-[#e3e7ef] bg-white p-5">
      <div className="mb-4 grid h-12 w-12 place-items-center rounded-xl bg-[#edf1fa] text-[#26469b]">
        <Icon name={program.icon} className="h-6 w-6" />
      </div>

      <h3 className="font-extrabold text-[#173472]">
        {program.title}
      </h3>

      <p className="mt-2 text-sm leading-6 text-[#68758c]">
        {program.description}
      </p>

      <p className="mt-4 border-t border-[#e7eaf1] pt-3 text-xs font-semibold leading-5 text-[#26469b]">
        {program.detail}
      </p>

      <div className="mt-auto pt-5">
        {program.volunteer ? (
          campusVolunteerEnabled ? (
            <Link
              href={manageVolunteer
                ? "/dashboard/student/volunteering"
                : "/campus/volunteer"}
              className="flex w-full justify-center rounded-xl border border-[#26469b] px-4 py-3 text-sm font-bold text-[#26469b]"
            >
              {manageVolunteer
                ? "Manage volunteering"
                : "Join as a Volunteer"}
            </Link>
          ) : (
            <button
              type="button"
              disabled
              className="w-full rounded-xl border px-4 py-3 text-sm text-slate-500"
            >
              Volunteer applications coming soon
            </button>
          )
        ) : (
          <a
            href="#applications"
            className="flex w-full justify-center rounded-xl bg-[#26469b] px-4 py-3 text-sm font-bold text-white"
          >
            {program.action}
          </a>
        )}
      </div>
    </article>
  );
}


// Display the Campus frontend without submitting or storing data.
export default function CampusContent() {
  const { user, loading } = useAuth();

  const accountId = String(user?.id ?? user?.userId ?? "");

  const [membershipSnapshot, setMembershipSnapshot] =
    useState(null);

  const [selectedPartnerId, setSelectedPartnerId] =
    useState("");

  const [membershipRefresh, setMembershipRefresh] = useState(0);
  const role = user?.role;

  useEffect(() => {
    if (!campusMembershipEnabled || loading ||
        role !== "student" || !accountId) return;

    const controller = new AbortController();

    async function load() {
      try {
        const response = await fetch("/api/profile/campus/memberships", {
          credentials: "same-origin",
          cache: "no-store",
          signal: controller.signal
        });

        const data = await response.json();

        if (!response.ok || data.success !== true ||
            !Array.isArray(data.memberships)) {
          throw new Error(data.message || "Unable to retrieve campuses.");
        }

        if (!controller.signal.aborted) {
          setMembershipSnapshot({
            accountId,
            memberships: data.memberships
          });
        }
      } catch (error) {
        if (!controller.signal.aborted) {
          setMembershipSnapshot({
            accountId,
            error: error.message
          });
        }
      }
    }

    void load();
    return () => controller.abort();
  }, [accountId, loading, role, membershipRefresh]);

  const membershipError =
    membershipSnapshot?.accountId === accountId
      ? membershipSnapshot?.error
      : null;

  const membershipLoaded = Boolean(
    !loading &&
    accountId &&
    user?.role === "student" &&
    membershipSnapshot?.accountId === accountId &&
    Array.isArray(membershipSnapshot.memberships)
  );

  const canManageVolunteer =
    campusVolunteerEnabled &&
    membershipLoaded &&
    membershipSnapshot.memberships.some(
      membership =>
        membership.affiliationType === "student" &&
        membership.institutionEnabled === true
    );

  const partnerMemberships = membershipLoaded
    ? membershipSnapshot.memberships.filter(
        membership =>
          membership.institutionEnabled === true &&
          membership.peerTutoringPartner === true
      )
    : [];

  const selectedPartner =
    partnerMemberships.find(
      membership =>
        membership.institutionId === selectedPartnerId
    ) || partnerMemberships[0];

  const showTutoring =
    !campusMembershipEnabled ||
    (!loading && (!user || user.role !== "student")) ||
    (
      membershipLoaded &&
      (
        membershipSnapshot.memberships.length === 0 ||
        Boolean(selectedPartner)
      )
    );

  const showMembership =
    membershipLoaded &&
    membershipSnapshot.memberships.length > 0;

  return (
    <main className="min-w-0 space-y-5 pb-24 lg:pb-0">

      {showTutoring && !showMembership && (
        <>
      {/* Campus introduction */}
      <section className="overflow-hidden rounded-2xl bg-[#173472] p-6 text-white @min-[600px]/platform:p-9">
        <div className="mb-5 flex items-center justify-between gap-3">
          <div className="grid h-14 w-14 place-items-center rounded-2xl bg-white/10 text-[#f5c518]">
            <Icon name="courses" className="h-8 w-8" />
          </div>
        </div>

        <p className="text-xs font-bold uppercase tracking-widest text-[#f5c518]">
          Your school. Your community.
        </p>

        <h1 className="mt-3 text-3xl font-extrabold tracking-tight @min-[600px]/platform:text-4xl">
          TuLinkUp Campus
        </h1>

        <h2 className="mt-3 text-lg font-bold">
          Learn from your peers. Succeed together.
        </h2>

        <p className="mt-3 max-w-xl text-sm leading-7 text-blue-100">
          Connect with institution-approved peer tutors,
          discover course-specific academic support and
          contribute to your campus learning community.
        </p>

        <CampusJoinLink className="inline-flex items-center justify-center rounded-xl bg-[#f5c518] px-5 py-3 text-sm font-extrabold text-[#173472] disabled:cursor-not-allowed" />
      </section>

        </>
      )}

      {campusMembershipEnabled && role === "student" && !membershipLoaded && (
        <section className="panel p-5">
          {membershipError ? (
            <>
              <p role="alert" className="text-sm text-red-700">
                {membershipError}
              </p>
              <button
                type="button"
                onClick={() => setMembershipRefresh(value => value + 1)}
                className="mt-3 text-sm font-bold text-[#26469b]"
              >
                Try again
              </button>
            </>
          ) : (
            <p role="status" className="text-sm text-slate-600">
              Checking your campus membership...
            </p>
          )}
        </section>
      )}

      {showMembership && (
        <section className="panel space-y-4 p-5">
          <h1 className="text-xl font-extrabold text-[#173472]">
            Your campuses
          </h1>

          {membershipSnapshot.memberships.map(membership => (
            <div key={membership.institutionId} className="flex items-start gap-3">
              <div className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-[#edf1fa] text-[#26469b]">
                <Icon name="courses" className="h-6 w-6" />
              </div>
              <div>
                <h2 className="font-bold text-[#173472]">
                  {membership.institutionName}
                </h2>
                <p className="text-sm text-slate-600">
                  {membership.programName ? membership.programName + " · " : ""}
                  <span className="capitalize">{membership.affiliationType}</span>
                </p>
                <p className="mt-1 text-xs font-semibold text-emerald-700">
                  Verified institutional email
                </p>
              </div>
            </div>
          ))}

          <div className="flex flex-wrap gap-4 border-t border-[#e3e7ef] pt-3">
            <Link
              href="/dashboard/student/campuses"
              className="text-sm font-bold text-[#26469b]"
            >
              Manage campuses
            </Link>

            {canManageVolunteer && (
              <Link
                href="/dashboard/student/volunteering"
                className="text-sm font-bold text-[#26469b]"
              >
                Volunteer tutoring
              </Link>
            )}
          </div>
        </section>
      )}

      {canManageVolunteer && (
        <CampusVolunteerDirectory
          key={accountId}
          memberships={membershipSnapshot.memberships}
        />
      )}

      {showTutoring && (
        <>
          {selectedPartner && (
            <section className="panel space-y-3 p-5">
              <label
                htmlFor="peer-tutoring-campus"
                className="block text-sm font-bold text-[#173472]"
              >
                Peer tutoring campus
              </label>

              <select
                id="peer-tutoring-campus"
                value={selectedPartner.institutionId}
                onChange={event =>
                  setSelectedPartnerId(event.target.value)
                }
                className="w-full rounded-xl border border-[#e3e7ef] p-3 text-sm"
              >
                {partnerMemberships.map(membership => (
                  <option
                    key={membership.institutionId}
                    value={membership.institutionId}
                  >
                    {membership.institutionName}
                  </option>
                ))}
              </select>
            </section>
          )}



      {/* Campus feature navigation */}


      {/* Institution-managed tutoring programs */}
      <section className="panel p-5">
        <SectionHeading
          title="Campus tutoring programs"
          description="Academic support designed around your institution's policies and student needs."
        />

        <div className="grid gap-3 @min-[560px]/platform:grid-cols-2">
          {programs.map((program) => (
            <ProgramCard
              key={program.title}
              program={program}
              manageVolunteer={canManageVolunteer}
            />
          ))}
        </div>
      </section>

      {/* Campus tutor discovery preview */}
      <section id="peer-tutors" className="panel scroll-mt-28 p-5 sm:p-6">
        <h2 className="text-xl font-extrabold text-[#173472]">
          Find peer tutors at your school
        </h2>

        <p className="mt-2 text-sm leading-6 text-[#68758c]">
          Discover approved peer tutors by course, subject and availability.
        </p>

        {/* Campus tutor search preview */}
        <div className="mt-5 space-y-3">
          <div className="flex flex-col gap-3 @min-[480px]/platform:flex-row">
            <div className="relative min-w-0 flex-1">
              <Icon
                name="search"
                className="absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-[#68758c]"
              />

              <input
                type="search"
                aria-label="Search campus peer tutors"
                placeholder="Search course, subject or tutor name"
                disabled
                className="w-full rounded-xl border border-[#e3e7ef] bg-white py-3 pl-12 pr-4 text-sm text-[#17233d] disabled:cursor-not-allowed"
              />
            </div>

            <button
              type="button"
              disabled
              className="rounded-xl bg-[#26469b] px-6 py-3 text-sm font-bold text-white disabled:cursor-not-allowed"
            >
              Search
            </button>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <select
              aria-label="Filter by subject"
              disabled
              className="min-w-0 rounded-xl border border-[#e3e7ef] bg-white px-3 py-3 text-sm text-[#68758c]"
            >
              <option>All subjects</option>
            </select>

            <select
              aria-label="Filter by availability"
              disabled
              className="min-w-0 rounded-xl border border-[#e3e7ef] bg-white px-3 py-3 text-sm text-[#68758c]"
            >
              <option>Any availability</option>
            </select>
          </div>
        </div>

        {/* Campus tutor directory empty state */}
        <div className="mt-5 rounded-2xl border border-[#e3e7ef] bg-[#f7f9fd] px-5 py-10 text-center">
          <div className="mx-auto grid h-16 w-16 place-items-center rounded-full bg-[#edf1fa]">
            <Icon
              name="user"
              className="h-8 w-8 text-[#26469b]"
            />
          </div>

          <h3 className="mt-4 text-lg font-extrabold text-[#173472]">
            Your campus tutor directory
          </h3>

          <p className="mx-auto mt-2 max-w-md text-sm leading-6 text-[#68758c]">
            Join your campus to discover and book approved peer tutors
            from your college or university.
          </p>

          <CampusJoinLink className="mt-5 rounded-xl bg-[#26469b] px-5 py-3 text-sm font-bold text-white disabled:cursor-not-allowed" />

          <p className="mt-3 text-xs text-[#68758c]">
            {campusMembershipEnabled
              ? "Institution-approved tutor search is coming soon."
              : "Campus membership and tutor search are coming soon."}
          </p>
        </div>
      </section>


      {/* Tutor application process */}
      <section
        id="applications"
        className="panel scroll-mt-40 p-5"
      >
        <SectionHeading
          title="Become an institution-sponsored peer tutor"
          description="Successfully completed a course? Help other students succeed."
        />

        <ol className="space-y-4">
          {applicationSteps.map((step, index) => (
            <li key={step.title} className="flex items-start gap-3">
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[#edf1fa] text-sm font-extrabold text-[#26469b]">
                {index + 1}
              </span>

              <div>
                <h3 className="text-sm font-extrabold text-[#173472]">
                  {step.title}
                </h3>

                <p className="mt-1 text-sm leading-6 text-[#68758c]">
                  {step.description}
                </p>
              </div>
            </li>
          ))}
        </ol>

      </section>

      {/* Institutional partnership information */}
      <section
        id="institutions"
        className="panel scroll-mt-40 p-5"
      >
        <div className="mb-4 grid h-12 w-12 place-items-center rounded-xl bg-[#edf1fa] text-[#26469b]">
          <Icon name="courses" className="h-6 w-6" />
        </div>

        <SectionHeading
          title="For colleges and universities"
          description="Manage your peer tutoring program through TuLinkUp while maintaining control over academic standards, tutor selection and institutional funding."
        />

        <ul className="space-y-3">
          {[
            "Define institution-specific academic requirements",
            "Manage course-specific tutor vacancies",
            "Review applications and approve qualified tutors",
            "Manage waitlists when tutoring positions are full",
            "Determine tutor compensation and funding",
            "Manage volunteer tutoring opportunities",
            "Track tutoring participation and outcomes",
          ].map((feature) => (
            <li
              key={feature}
              className="flex items-start gap-3 text-sm leading-6 text-[#334155]"
            >
              <span
                aria-hidden="true"
                className="mt-2 h-2 w-2 shrink-0 rounded-full bg-[#f5c518]"
              />

              {feature}
            </li>
          ))}
        </ul>

        <button
          type="button"
          disabled
          className="btn-primary mt-6 w-full cursor-not-allowed opacity-50"
        >
          Partner with TuLinkUp — Coming soon
        </button>
      </section>

      <p className="px-2 text-center text-xs leading-5 text-[#68758c]">
        {campusMembershipEnabled
          ? "Campus email verification is available. Tutor applications, bookings and funding are not yet available."
          : "TuLinkUp Campus is currently a frontend preview. Institutional partnerships, verification, applications, bookings and funding are not yet available."}
      </p>
        </>
      )}
    </main>
  );
}
