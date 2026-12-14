"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import CampusVolunteerSchedule from "./CampusVolunteerSchedule";
import { useAuth } from "@/context/AuthContext";

import CampusVolunteerActivity from "./CampusVolunteerActivity";

const API = "/api/profile/campus";

const fieldClass =
  "w-full rounded-xl border border-[#dce2ec] bg-white px-4 py-3 text-sm outline-none focus:border-[#26469b] focus:ring-2 focus:ring-[#26469b]/15";

const buttonClass =
  "rounded-xl bg-[#26469b] px-5 py-3 text-sm font-bold text-white hover:bg-[#173472] disabled:opacity-50";

const initialForm = {
  institutionId: "",
  topicType: "course",
  topicName: "",
  courseCode: "",
  experienceSummary: "",
  completedCourseConfirmed: false,
  freeOfCharge: false,
  guidelinesAccepted: false,
};

const statusStyles = {
  pending: "bg-amber-50 text-amber-800",
  approved: "bg-emerald-50 text-emerald-800",
  declined: "bg-red-50 text-red-800",
  withdrawn: "bg-slate-100 text-slate-600",
  revoked: "bg-red-50 text-red-800",
};

async function request(path, options = {}) {
  const response = await fetch(`${API}/${path}`, {
    credentials: "same-origin",
    cache: "no-store",
    ...options,
    headers: {
      ...(options.body
        ? { "Content-Type": "application/json" }
        : {}),
    },
  });

  const data = await response.json().catch(() => null);

  if (!response.ok || data?.success !== true) {
    throw new Error(
      data?.message ||
      "Volunteer applications are temporarily unavailable."
    );
  }

  return data;
}

function VolunteerForm({ summary = false }) {
  const [memberships, setMemberships] = useState([]);
  const [applications, setApplications] = useState([]);
  const [guidelines, setGuidelines] = useState([]);
  const [guidelinesVersion, setGuidelinesVersion] =
    useState(null);

  const [form, setForm] = useState(initialForm);
  const [showAvailability, setShowAvailability] = useState(false);
  const [showApplicationForm, setShowApplicationForm] =
    useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    const controller = new AbortController();

    async function load() {
      try {
        const [campus, volunteer] = await Promise.all([
          request("memberships", {
            signal: controller.signal,
          }),
          request("volunteer-applications", {
            signal: controller.signal,
          }),
        ]);

        if (controller.signal.aborted) return;

        setMemberships(
          campus.memberships.filter(membership =>
            membership.affiliationType === "student" &&
            membership.institutionEnabled === true
          )
        );

        setApplications(volunteer.applications);
        setGuidelines(volunteer.guidelines);
        setGuidelinesVersion(volunteer.guidelinesVersion);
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

    void load();

    return () => controller.abort();
  }, []);

  function update(field, value) {
    setForm(previous => ({
      ...previous,
      [field]: value,
    }));
  }

  async function withdraw(application) {
    if (
      busy ||
      !["pending", "approved"].includes(application.status)
    ) {
      return;
    }

    if (!window.confirm(
      "Withdraw this volunteer application? You can apply again later."
    )) {
      return;
    }

    setBusy(true);
    setError("");
    setNotice("");

    try {
      await request(
        `volunteer-applications/${application.applicationId}/withdraw`,
        {
          method: "POST",
          body: JSON.stringify({}),
        }
      );

      setApplications(previous =>
        previous.map(item =>
          item.applicationId === application.applicationId
            ? { ...item, status: "withdrawn" }
            : item
        )
      );

      setNotice("Your volunteer application has been withdrawn.");
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function submit(event) {
    event.preventDefault();

    if (busy || !guidelinesVersion) return;

    setBusy(true);
    setError("");
    setNotice("");

    try {
      const data = await request(
        "volunteer-applications",
        {
          method: "POST",
          body: JSON.stringify({
            ...form,
            courseCode:
              form.topicType === "course"
                ? form.courseCode.trim() || null
                : null,
            guidelinesVersion,
          }),
        }
      );

      setApplications(previous => [
        data.application,
        ...previous,
      ]);

      setForm(initialForm);
      setShowApplicationForm(false);

      setNotice(
        "Your volunteer application has been submitted for TuLinkUp review."
      );
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  const canAddSubject =
    !summary && !loading && guidelinesVersion &&
    memberships.length > 0 && applications.length > 0;

  const canManageAvailability =
    !summary && !loading && applications.some(
      application => application.status === "approved"
    );

  const managementButtonClass =
    "flex min-h-12 w-full items-center justify-center rounded-xl border border-[#26469b] px-4 py-3 text-center text-sm font-bold text-[#26469b] hover:bg-[#edf1fa] disabled:opacity-50";

  return (
    <div className="space-y-5">
      {loading && (
        <p role="status" className="text-sm text-slate-600">
          Loading volunteer applications...
        </p>
      )}

      {error && (
        <p
          role="alert"
          className="rounded-xl bg-red-50 p-3 text-sm text-red-800"
        >
          {error}
        </p>
      )}

      {notice && (
        <p
          role="status"
          className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800"
        >
          {notice}
        </p>
      )}

      {!summary && !loading && applications.length > 0 && (
        <CampusVolunteerActivity />
      )}

      {applications.length > 0 && (
        <div className="space-y-3">
          <h2 className="font-bold text-[#173472]">
            Your volunteer applications
          </h2>

          {applications.map(application => (
            <article
              key={application.applicationId}
              className="rounded-xl border border-[#e3e7ef] p-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h3 className="font-bold">
                  {application.topicName}
                </h3>

                <span
                  className={`rounded-full px-3 py-1 text-xs font-semibold ${
                    statusStyles[application.status] ||
                    statusStyles.pending
                  }`}
                >
                  {application.status === "pending"
                    ? "Pending review"
                    : application.status}
                </span>
              </div>

              <p className="mt-1 text-sm text-slate-600">
                {application.institutionName}
                {application.courseCode
                  ? ` · ${application.courseCode}`
                  : ""}
              </p>

              {["pending", "approved"].includes(
                application.status
              ) && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void withdraw(application)}
                  className="mt-3 text-sm font-semibold text-red-700 disabled:opacity-50"
                >
                  {application.status === "approved"
                    ? "Stop volunteering"
                    : "Withdraw application"}
                </button>
              )}

              {application.status === "approved" && (
                <p className="mt-3 text-sm text-emerald-700">
                  Your volunteer application is approved.
                  Set your availability to receive free tutoring requests.
                </p>
              )}
            </article>
          ))}
        </div>
      )}

      {!loading && guidelinesVersion && memberships.length === 0 && (
        <div className="space-y-3 rounded-xl bg-slate-50 p-4">
          <p className="text-sm text-slate-600">
            Join and verify your campus as a current student
            before applying to volunteer.
          </p>

          <Link
            href="/campus/join"
            className="inline-block text-sm font-bold text-[#26469b]"
          >
            Join your campus
          </Link>
        </div>
      )}

      {summary && !loading && guidelinesVersion && memberships.length > 0 && (
        <Link
          href="/campus/volunteer"
          className="inline-flex rounded-xl border border-[#26469b] px-4 py-3 text-sm font-bold text-[#26469b]"
        >
          {applications.length === 0
            ? "Join as a Volunteer"
            : applications.some(application =>
                ["pending", "approved"].includes(application.status)
              )
              ? "Apply for another subject"
              : "Apply again"}
        </Link>
      )}

      {(canAddSubject || canManageAvailability) && (
        <div className={`grid gap-3 ${
          canAddSubject && canManageAvailability
            ? "sm:grid-cols-2"
            : ""
        }`}>
          {canAddSubject && (
            <button
              type="button"
              disabled={busy}
              aria-expanded={showApplicationForm}
              onClick={() => setShowApplicationForm(value => !value)}
              className={managementButtonClass}
            >
              {showApplicationForm
                ? "Close application form"
                : "Add a course or subject"}
            </button>
          )}

          {canManageAvailability && (
            <button
              type="button"
              disabled={busy}
              aria-expanded={showAvailability}
              aria-controls="volunteer-availability-editor"
              onClick={() => setShowAvailability(value => !value)}
              className={managementButtonClass}
            >
              {showAvailability
                ? "Hide availability"
                : "Manage availability"}
            </button>
          )}
        </div>
      )}

      {canManageAvailability && (
        <div
          id="volunteer-availability-editor"
          hidden={!showAvailability}
        >
          <CampusVolunteerSchedule />
        </div>
      )}

      {!summary && !loading && guidelinesVersion &&
        memberships.length > 0 &&
        (applications.length === 0 || showApplicationForm) && (
        <form onSubmit={submit} className="space-y-4">
          <fieldset
            disabled={busy}
            className="space-y-4"
          >
            <h2 className="text-lg font-bold text-[#173472]">
              Volunteer application
            </h2>

            <p className="text-sm text-slate-600">
              Once approved, your name and approved teaching topics
              will appear to verified students at your institution.
              You can stop volunteering at any time.
            </p>

            <label className="block space-y-2 text-sm font-semibold">
              <span>Your verified campus</span>

              <select
                className={fieldClass}
                value={form.institutionId}
                required
                onChange={event =>
                  update("institutionId", event.target.value)
                }
              >
                <option value="">Select your campus</option>

                {memberships.map(membership => (
                  <option
                    key={membership.institutionId}
                    value={membership.institutionId}
                  >
                    {membership.institutionName}
                  </option>
                ))}
              </select>
            </label>

            <label className="block space-y-2 text-sm font-semibold">
              <span>What would you like to tutor?</span>

              <select
                className={fieldClass}
                value={form.topicType}
                onChange={event => {
                  update("topicType", event.target.value);
                  update("courseCode", "");
                }}
              >
                <option value="course">Completed course</option>
                <option value="subject">Subject</option>
              </select>
            </label>

            <label className="block space-y-2 text-sm font-semibold">
              <span>Course or subject name</span>

              <input
                required
                maxLength={200}
                className={fieldClass}
                placeholder="e.g. Mathematics or Graphic Design"
                value={form.topicName}
                onChange={event =>
                  update("topicName", event.target.value)
                }
              />
            </label>

            {form.topicType === "course" && (
              <label className="block space-y-2 text-sm font-semibold">
                <span>Course code (optional)</span>

                <input
                  maxLength={50}
                  className={fieldClass}
                  placeholder="e.g. DSGN1626"
                  value={form.courseCode}
                  onChange={event =>
                    update("courseCode", event.target.value)
                  }
                />
              </label>
            )}

            <label className="block space-y-2 text-sm font-semibold">
              <span>Relevant experience and motivation</span>

              <textarea
                required
                minLength={20}
                maxLength={1000}
                rows={5}
                className={fieldClass}
                value={form.experienceSummary}
                placeholder="Describe your experience and why you would like to help fellow students."
                onChange={event =>
                  update("experienceSummary", event.target.value)
                }
              />

              <span className="block text-xs font-normal text-slate-500">
                {form.experienceSummary.length}/1000 characters
              </span>
            </label>

            <div className="space-y-3 rounded-xl border border-[#e3e7ef] p-4">
              <h3 className="font-bold text-[#173472]">
                Volunteer guidelines
              </h3>

              <ul className="list-disc space-y-2 pl-5 text-sm leading-6 text-slate-600">
                {guidelines.map(rule => (
                  <li key={rule}>{rule}</li>
                ))}
              </ul>
            </div>

            <label className="flex items-start gap-3 text-sm">
              <input
                type="checkbox"
                required
                checked={form.completedCourseConfirmed}
                onChange={event =>
                  update(
                    "completedCourseConfirmed",
                    event.target.checked
                  )
                }
              />

              <span>
                I have successfully studied this course or subject
                and can provide appropriate academic support.
              </span>
            </label>

            <label className="flex items-start gap-3 text-sm">
              <input
                type="checkbox"
                required
                checked={form.freeOfCharge}
                onChange={event =>
                  update("freeOfCharge", event.target.checked)
                }
              />

              <span>
                I agree to provide volunteer tutoring free of charge.
              </span>
            </label>

            <label className="flex items-start gap-3 text-sm">
              <input
                type="checkbox"
                required
                checked={form.guidelinesAccepted}
                onChange={event =>
                  update(
                    "guidelinesAccepted",
                    event.target.checked
                  )
                }
              />

              <span>
                I have read and agree to the volunteer guidelines.
              </span>
            </label>

            <button
              type="submit"
              className={buttonClass}
              disabled={
                busy ||
                !form.completedCourseConfirmed ||
                !form.freeOfCharge ||
                !form.guidelinesAccepted
              }
            >
              {busy
                ? "Submitting..."
                : "Submit volunteer application"}
            </button>
          </fieldset>
        </form>
      )}
    </div>
  );
}

export default function CampusVolunteerApplication({ summary = false }) {
  const { user, loading } = useAuth();

  const Heading = summary ? "h3" : "h1";

  return (
    <section className={summary
      ? "space-y-5 rounded-2xl border border-[#e3e7ef] bg-white p-5"
      : "panel space-y-5 p-5"}>
      <div>
        <Heading className="text-xl font-extrabold text-[#173472]">
          Volunteer Peer Tutoring
        </Heading>

        <p className="mt-2 text-sm leading-6 text-slate-600">
          Share your knowledge and support fellow students.
          Independent volunteer tutoring is free and does not
          require a partnership with your institution.
        </p>
      </div>

      {loading ? (
        <p className="text-sm text-slate-500">
          Checking your account...
        </p>
      ) : !user ? (
        <Link href="/login" className={buttonClass}>
          Sign in to apply
        </Link>
      ) : user.role !== "student" ? (
        <p className="text-sm text-slate-600">
          Volunteer applications are for verified student accounts.
        </p>
      ) : (
        <VolunteerForm key={user.id || user.userId} summary={summary} />
      )}
    </section>
  );
}
