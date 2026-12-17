"use client";

import { useEffect, useState } from "react";

const API = "/api/admin/campus/volunteer-applications";

const reasonLabels = {
  eligible: "Eligibility requirements met",
  voluntary_withdrawal: "Student withdrew voluntarily",
  insufficient_information: "Insufficient information",
  eligibility_not_met: "Eligibility requirements not met",
  policy_violation: "Policy violation",
  membership_inactive: "Campus membership inactive",
};

const reasons = {
  approved: ["eligible"],
  declined: [
    "insufficient_information",
    "eligibility_not_met",
    "policy_violation",
  ],
  revoked: [
    "membership_inactive",
    "eligibility_not_met",
    "policy_violation",
  ],
};

const statusStyles = {
  pending: "bg-amber-50 text-amber-800",
  approved: "bg-emerald-50 text-emerald-800",
  declined: "bg-red-50 text-red-800",
  revoked: "bg-red-50 text-red-800",
  withdrawn: "bg-slate-100 text-slate-700",
};

const fieldClass =
  "rounded-xl border border-[#dce2ec] bg-white px-3 py-2 text-sm";

async function request(path = "", options = {}) {
  const response = await fetch(API + path, {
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
      data?.error ||
      "Volunteer administration is temporarily unavailable."
    );
  }

  return data;
}

function ReviewHistory({ applicationId }) {
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [events, setEvents] = useState([]);
  const [error, setError] = useState("");

  async function toggle() {
    if (open) {
      setOpen(false);
      return;
    }

    setOpen(true);
    setLoading(true);
    setError("");

    try {
      const result = await request(
        `/${applicationId}/review-history`
      );

      setEvents(result.events);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="space-y-3">
      <button
        type="button"
        disabled={loading}
        className="text-sm font-semibold text-[#26469b]"
        onClick={() => void toggle()}
      >
        {open ? "Hide review history" : "View review history"}
      </button>

      {open && (
        <div className="space-y-3 rounded-xl bg-slate-50 p-4">
          {loading && (
            <p className="text-sm">Loading history...</p>
          )}

          {error && (
            <p role="alert" className="text-sm text-red-700">
              {error}
            </p>
          )}

          {!loading && !error && events.length === 0 && (
            <p className="text-sm text-slate-500">
              No review decisions recorded.
            </p>
          )}

          {events.map(event => (
            <div
              key={event.eventId}
              className="space-y-1 border-b border-slate-200 pb-3 text-sm last:border-b-0 last:pb-0"
            >
              <p className="font-semibold">
                {event.previousStatus} → {event.newStatus}
              </p>

              <p>
                {reasonLabels[event.reasonCode] ||
                  event.reasonCode}
              </p>

              <p className="text-xs text-slate-500">
                {event.actorType === "student"
                  ? "Student"
                  : "Administrator"} #{event.actorId}
                {" · "}
                {new Date(event.createdAt).toLocaleString()}
              </p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function DecisionForm({
  application,
  busy,
  onDecision,
}) {
  const [decision, setDecision] = useState("");
  const [reason, setReason] = useState("");

  const options =
    application.status === "pending"
      ? [
          ...(application.eligibleMembership
            ? ["approved"]
            : []),
          "declined",
        ]
      : application.status === "approved"
        ? ["revoked"]
        : [];

  if (options.length === 0) return null;

  function submit(event) {
    event.preventDefault();

    if (
      busy ||
      !options.includes(decision) ||
      !reasons[decision]?.includes(reason)
    ) {
      return;
    }

    const confirmed = window.confirm(
      `Change this volunteer application to ${decision}?`
    );

    if (confirmed) {
      void onDecision(application, decision, reason);
    }
  }

  return (
    <form
      onSubmit={submit}
      className="space-y-3 rounded-xl border border-[#e3e7ef] bg-slate-50 p-4"
    >
      <fieldset disabled={busy} className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="space-y-1 text-sm font-semibold">
            <span>Review decision</span>

            <select
              required
              value={decision}
              className={`${fieldClass} w-full`}
              onChange={event => {
                const value = event.target.value;

                setDecision(value);
                setReason(
                  value === "approved" ? "eligible" : ""
                );
              }}
            >
              <option value="">Select a decision</option>

              {options.map(option => (
                <option key={option} value={option}>
                  {option === "approved"
                    ? "Approve"
                    : option === "declined"
                      ? "Decline"
                      : "Revoke approval"}
                </option>
              ))}
            </select>
          </label>

          <label className="space-y-1 text-sm font-semibold">
            <span>Decision reason</span>

            <select
              required
              value={reason}
              className={`${fieldClass} w-full`}
              onChange={event =>
                setReason(event.target.value)
              }
            >
              <option value="">Select reason</option>

              {(reasons[decision] || []).map(option => (
                <option key={option} value={option}>
                  {reasonLabels[option]}
                </option>
              ))}
            </select>
          </label>
        </div>

        <button
          type="submit"
          disabled={!decision || !reason || busy}
          className="rounded-xl bg-[#26469b] px-4 py-2 text-sm font-bold text-white disabled:opacity-50"
        >
          {busy ? "Saving..." : "Confirm decision"}
        </button>
      </fieldset>
    </form>
  );
}

export default function AdminCampusVolunteerApplications({
  canDecide,
  canReadHistory,
}) {
  const [status, setStatus] = useState("pending");
  const [applications, setApplications] = useState([]);
  const [revision, setRevision] = useState(0);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    const controller = new AbortController();

    async function load() {
      try {
        const result = await request(
          `?status=${encodeURIComponent(status)}`,
          { signal: controller.signal }
        );

        if (!controller.signal.aborted) {
          setApplications(result.applications);
        }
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
  }, [status, revision]);

  function refresh() {
    setLoading(true);
    setError("");
    setRevision(previous => previous + 1);
  }

  async function decide(application, decision, reason) {
    if (!canDecide || busy || loading) return;

    setBusy(true);
    setError("");
    setNotice("");

    try {
      await request(
        `/${application.applicationId}/decision`,
        {
          method: "PATCH",
          body: JSON.stringify({
            status: decision,
            expectedStatus: application.status,
            reason,
          }),
        }
      );

      setNotice("Volunteer review decision recorded.");
      refresh();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      <section className="panel space-y-4 p-5">
        <div>
          <h1 className="text-2xl font-extrabold text-[#173472]">
            Campus volunteers
          </h1>

          <p className="mt-2 text-sm text-slate-600">
            Review independent unpaid peer tutoring applications.
          </p>
        </div>

        <div className="flex flex-wrap items-end gap-3">
          <label className="space-y-1 text-sm font-semibold">
            <span>Application status</span>

            <select
              className={`${fieldClass} block`}
              value={status}
              disabled={busy}
              onChange={event => {
                setLoading(true);
                setError("");
                setNotice("");
                setStatus(event.target.value);
              }}
            >
              <option value="pending">Pending</option>
              <option value="approved">Approved</option>
              <option value="declined">Declined</option>
              <option value="revoked">Revoked</option>
              <option value="withdrawn">Withdrawn</option>
              <option value="all">All applications</option>
            </select>
          </label>

          <button
            type="button"
            disabled={busy || loading}
            onClick={refresh}
            className="rounded-xl border px-4 py-2 text-sm font-semibold"
          >
            Refresh
          </button>
        </div>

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

        {loading && (
          <p role="status" className="text-sm text-slate-500">
            Loading applications...
          </p>
        )}
      </section>

      {!loading && !error && applications.length === 0 && (
        <section className="panel p-5 text-sm text-slate-600">
          No applications match this filter.
        </section>
      )}

      {!loading && applications.map(application => (
        <article
          key={`${application.applicationId}-${application.status}`}
          className="panel space-y-4 p-5"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="font-extrabold text-[#173472]">
                {application.applicantName}
              </h2>

              <p className="mt-1 text-sm text-slate-600">
                {application.institutionName}
              </p>
            </div>

            <span
              className={`rounded-full px-3 py-1 text-xs font-semibold ${
                statusStyles[application.status] ||
                statusStyles.pending
              }`}
            >
              {application.status}
            </span>
          </div>

          <div className="space-y-1 text-sm">
            <p>
              <strong>Topic: </strong>
              {application.topicName}
            </p>

            {application.courseCode && (
              <p>
                <strong>Course code: </strong>
                {application.courseCode}
              </p>
            )}

            <p>
              <strong>Student ID: </strong>
              {application.userId}
            </p>

            <p>
              <strong>Guidelines accepted: </strong>
              {application.guidelinesVersion}
            </p>

            <p>
              <strong>Academic completion: </strong>
              {application.completionConfirmed
                ? "Self-declared by applicant"
                : "Not confirmed"}
            </p>

            <p>
              <strong>Membership eligibility: </strong>
              {application.eligibleMembership
                ? "Active verified membership"
                : "Inactive or ineligible"}
            </p>

            <p className="text-slate-500">
              Submitted{" "}
              {new Date(application.submittedAt).toLocaleString()}
            </p>
          </div>

          <div className="rounded-xl bg-slate-50 p-4">
            <h3 className="text-sm font-bold">
              Relevant experience and motivation
            </h3>

            <p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-slate-600">
              {application.experienceSummary}
            </p>
          </div>

          {application.schoolDecision && <p className="font-bold">Institution review · {application.schoolDecision}</p>}
          {application.decisionReason && (
            <p className="text-sm text-slate-600">
              Latest decision:{" "}
              {reasonLabels[application.decisionReason]}
            </p>
          )}

          {canDecide && (
            <DecisionForm
              application={application}
              busy={busy || Boolean(error)}
              onDecision={decide}
            />
          )}

          {canReadHistory && (
            <ReviewHistory
              applicationId={application.applicationId}
            />
          )}
        </article>
      ))}
    </div>
  );
}
