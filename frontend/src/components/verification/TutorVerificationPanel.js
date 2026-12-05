"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Icon } from "@/components/Icons";

const API = "/api/tutor-verifications";

const STATUS_LABELS = {
  pending: "Pending",
  under_review: "Under review",
  verified: "Approved",
  rejected: "Rejected",
  requires_resubmission: "Resubmission required",
  expired: "Expired",
  revoked: "Revoked",
};

// Display understandable verification status labels.
function statusLabel(status) {
  return STATUS_LABELS[status] || "Unknown status";
}

// Accept only hosted verification links from Didit.
function safeVerificationUrl(value) {
  if (typeof value !== "string") return null;

  try {
    const url = new URL(value);

    if (
      url.origin !== "https://verify.didit.me" ||
      !url.pathname.startsWith("/session/") ||
      url.pathname.length <= "/session/".length ||
      url.username ||
      url.password ||
      url.hash
    ) {
      return null;
    }

    return url.href;
  } catch {
    return null;
  }
}

// Format verification dates for display.
function formatDate(value) {
  if (!value) return "—";

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) return "—";

  return date.toLocaleDateString("en-CA", {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

// Display verification status without granting public badges.
function VerificationStatus({ record }) {
  const approved = record?.status === "verified";

  const label = !record
    ? "Not started"
    : approved && record.environment === "test"
      ? "Approved (sandbox)"
      : statusLabel(record.status);

  return (
    <span className="rounded-full bg-[#edf1fa] px-3 py-1 text-xs font-bold text-[#26469b]">
      {label}
    </span>
  );
}

// Manage the tutor's identity verification and history.
export function TutorVerificationPanel() {
  const [records, setRecords] = useState([]);
  const [loading, setLoading] = useState(true);
  const [starting, setStarting] = useState(false);
  const [backgroundBusy, setBackgroundBusy] = useState(false);
  const [backgroundConsent, setBackgroundConsent] = useState(false);
  const [backgroundMessage, setBackgroundMessage] = useState("");
  const [historyError, setHistoryError] = useState("");
  const [actionError, setActionError] = useState("");
  const [notice, setNotice] = useState("");

  const startLock = useRef(false);
  const requestVersion = useRef(0);

  // Retrieve the authenticated tutor's verification history.
  const loadHistory = useCallback(async () => {
    const version = ++requestVersion.current;

    setLoading(true);
    setHistoryError("");

    try {
      const response = await fetch(API, {
        method: "GET",
        cache: "no-store",
        credentials: "same-origin",
        redirect: "error",
        signal: AbortSignal.timeout(20000),
      });

      const data = await response.json();

      if (
        !response.ok ||
        data.success !== true ||
        !Array.isArray(data.verifications)
      ) {
        throw new Error("History unavailable.");
      }

      if (version === requestVersion.current) {
        setRecords(data.verifications);
      }
    } catch {
      if (version === requestVersion.current) {
        setHistoryError(
          "Unable to load verification history. Please refresh."
        );
      }
    } finally {
      if (version === requestVersion.current) {
        setLoading(false);
      }
    }
  }, []);

  // Load verification history when the page opens.
  useEffect(() => {
    // Schedule the initial request outside the effect body.
    const timer = window.setTimeout(() => {
      loadHistory();
    }, 0);

    // Cancel scheduled loading and invalidate stale responses.
    return () => {
      window.clearTimeout(timer);
      requestVersion.current += 1;
    };
  }, [loadHistory]);

  const identity = records.find(
    (record) => record.verification_type === "identity"
  );

  const background = records.find(
    (record) => record.verification_type === "background"
  );

  const approved = identity?.status === "verified";

  const backgroundCurrent = ["pending", "under_review", "verified"].includes(background?.status);

  async function startBackground(method) {
    if (backgroundBusy || loading || historyError || backgroundCurrent || !backgroundConsent) return;
    setBackgroundBusy(true);
    setBackgroundMessage("");
    try {
      const response = await fetch(`${API}/background/${method}/start`, {
        method: "POST", credentials: "same-origin", cache: "no-store",
        redirect: "error", signal: AbortSignal.timeout(45000)
      });
      const data = await response.json();
      if (!response.ok || data.success !== true || data.environment !== "test") {
        setBackgroundMessage("Sandbox request unavailable. Refresh before retrying.");
      } else {
        setBackgroundMessage(data.created
          ? "Sandbox request submitted for administrator review."
          : "An existing background request was found. Refresh your status.");
        setBackgroundConsent(false);
      }
    } catch {
      setBackgroundMessage("Unable to confirm the request. Refresh before retrying.");
    } finally {
      await loadHistory();
      setBackgroundBusy(false);
    }
  }

  // Start verification only through the authenticated API.
  async function startVerification() {
    if (
      startLock.current ||
      loading ||
      historyError ||
      approved
    ) {
      return;
    }

    startLock.current = true;
    setStarting(true);
    setActionError("");
    setNotice("");

    try {
      const response = await fetch(`${API}/identity/start`, {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.timeout(45000),
      });

      const data = await response.json();

      if (!response.ok || data.success !== true) {
        const recoveryCodes = [
          "VERIFICATION_ALREADY_PROCESSING",
          "VERIFICATION_RECONCILIATION_REQUIRED",
          "VERIFICATION_COMMIT_UNCERTAIN",
        ];

        if (recoveryCodes.includes(data.code)) {
          setNotice(
            "Your verification requires confirmation. Refresh your status before trying again."
          );
        } else if (response.status === 429) {
          setActionError(
            "Too many verification requests. Please try again later."
          );
        } else if (
          response.status === 401 ||
          response.status === 403
        ) {
          setActionError(
            "Please log in with an active tutor account."
          );
        } else {
          setActionError(
            "Identity verification is temporarily unavailable."
          );
        }

        await loadHistory();
        return;
      }

      if (data.environment !== "test") {
        throw new Error("Unexpected verification environment.");
      }

      if (data.verificationUrl) {
        const url = safeVerificationUrl(data.verificationUrl);

        if (!url) {
          throw new Error("Invalid verification link.");
        }

        window.location.assign(url);
        return;
      }

      setNotice(
        "An existing verification was found. Refresh your status or contact support if you cannot continue."
      );

      await loadHistory();
    } catch {
      setActionError(
        "Unable to confirm the verification request. Refresh your status before trying again."
      );

      await loadHistory();
    } finally {
      startLock.current = false;
      setStarting(false);
    }
  }

  return (
    <>
      {/* Identity verification */}
      <section className="panel p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-xl font-extrabold">
            Identity verification
          </h2>

          {!loading && !historyError && (
            <VerificationStatus record={identity} />
          )}
        </div>

        <p className="mt-2 text-[#71809a]">
          Confirm your identity securely through Didit.
        </p>

        <div className="mt-5 space-y-3">
          {[
            "Government-issued identification",
            "Facial matching and liveness check",
            "Secure third-party verification",
          ].map((item) => (
            <div
              key={item}
              className="flex items-center gap-3 text-sm text-[#5a6780]"
            >
              <Icon
                name="check"
                className="h-5 w-5 shrink-0 text-[#25ad61]"
              />
              {item}
            </div>
          ))}
        </div>

        <div className="mt-6 flex flex-wrap gap-3">
          {!approved && (
            <button
              type="button"
              onClick={startVerification}
              disabled={
                loading ||
                starting ||
                Boolean(historyError) ||
                identity?.status === "under_review"
              }
              className="btn-primary disabled:cursor-not-allowed disabled:opacity-50"
            >
              {starting
                ? "Preparing verification..."
                : identity?.status === "pending"
                  ? "Continue verification"
                  : identity
                    ? "Start new verification"
                    : "Verify my identity"}
            </button>
          )}

          <button
            type="button"
            onClick={loadHistory}
            disabled={loading || starting}
            className="btn-secondary disabled:opacity-50"
          >
            {loading ? "Refreshing..." : "Refresh status"}
          </button>
        </div>

        {approved && (
          <p className="mt-4 text-sm text-[#26469b]">
            Your sandbox identity verification was approved.
            This does not grant a public verified badge.
          </p>
        )}

        {actionError && (
          <p role="alert" className="mt-4 text-sm text-red-700">
            {actionError}
          </p>
        )}

        {notice && (
          <p
            role="status"
            className="mt-4 rounded-xl bg-[#edf1fa] p-3 text-sm text-[#173472]"
          >
            {notice}
          </p>
        )}

        <p className="mt-4 text-xs text-[#71809a]">
          Identity verification is currently in sandbox testing.
          Do not submit real identity documents during testing.
        </p>
      </section>

      {/* Background checks are separate from identity and always sandbox-only here. */}
      <section className="panel p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-xl font-extrabold">Background verification</h2>
          {!loading && !historyError && <VerificationStatus record={background} />}
        </div>
        <p className="mt-2 text-[#71809a]">Choose a background verification method independently of Didit identity verification.</p>
        <div className="mt-4 rounded-xl bg-[#edf1fa] p-3 text-sm text-[#173472]">
          Sandbox only. No real background check, paid order or public verified badge.
          Do not upload or send personal documents.
        </div>
        {background && <p className="mt-3 text-sm text-[#5a6780]">
          Latest method: {background.provider === "certn" ? "Certn simulation" : "Manual review"}
        </p>}
        {!backgroundCurrent && (
          <label className="mt-4 flex items-start gap-2 text-sm text-[#5a6780]">
            <input type="checkbox" checked={backgroundConsent} onChange={e => setBackgroundConsent(e.target.checked)} />
            I understand these are synthetic test records and no real screening will occur.
          </label>
        )}
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <div className="rounded-xl border border-[#edf0f5] p-4">
            <h3 className="font-bold">Manual verification</h3>
            <p className="mt-2 text-sm text-[#71809a]">Submit a built-in sample document record for administrator review. No file upload is accepted in sandbox.</p>
            <button type="button" className="btn-secondary mt-4 disabled:opacity-50"
              disabled={backgroundBusy || loading || !!historyError || backgroundCurrent || !backgroundConsent}
              onClick={() => startBackground("manual")}>Submit sample document</button>
          </div>
          <div className="rounded-xl border border-[#edf0f5] p-4">
            <h3 className="font-bold">Automated background check — Certn</h3>
            <p className="mt-2 text-sm text-[#71809a]">Simulate a provider report locally. The live Certn API is not connected.</p>
            <button type="button" className="btn-primary mt-4 disabled:opacity-50"
              disabled={backgroundBusy || loading || !!historyError || backgroundCurrent || !backgroundConsent}
              onClick={() => startBackground("certn")}>Start Certn simulation</button>
          </div>
        </div>
        <button type="button" onClick={loadHistory} disabled={loading || backgroundBusy}
          className="btn-secondary mt-4 disabled:opacity-50">Refresh background status</button>
        {backgroundMessage && <p role="status" className="mt-3 text-sm text-[#173472]">{backgroundMessage}</p>}
      </section>

      {/* Display actual verification records from the backend. */}
      <section className="panel p-6" aria-busy={loading}>
        <h2 className="text-xl font-extrabold">
          Verification history
        </h2>

        {loading ? (
          <p role="status" className="mt-5 text-sm text-[#71809a]">
            Loading verification history...
          </p>
        ) : historyError ? (
          <p role="alert" className="mt-5 text-sm text-red-700">
            {historyError}
          </p>
        ) : records.length === 0 ? (
          <div className="mt-5 rounded-xl bg-[#f7f9fd] p-8 text-center">
            <Icon
              name="book"
              className="mx-auto h-8 w-8 text-[#8190a8]"
            />

            <p className="mt-3 font-bold">
              No verification records
            </p>

            <p className="mt-2 text-sm text-[#71809a]">
              Your verification activity will appear here.
            </p>
          </div>
        ) : (
          <div className="mt-5 divide-y divide-[#edf0f5]">
            {records.map((record) => (
              <div
                key={record.id}
                className="flex flex-wrap items-center justify-between gap-3 py-4"
              >
                <div>
                  <p className="font-bold">
                    {record.verification_type === "identity"
                      ? "Identity verification"
                      : "Background verification (" + (record.provider === "certn" ? "Certn simulation" : "Manual") + ")"}
                  </p>

                  <p className="mt-1 text-xs text-[#71809a]">
                    Submitted {formatDate(record.submitted_at)}
                    {record.environment === "test"
                      ? " · Sandbox"
                      : ""}
                  </p>
                </div>

                <VerificationStatus record={record} />
              </div>
            ))}
          </div>
        )}
      </section>
    </>
  );
}
