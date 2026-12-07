"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Icon } from "@/components/Icons";
import TutorApplicationDraft from "@/components/TutorApplicationDraft";
import { isTutorBackgroundStatus } from "@/lib/backgroundVerification";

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
  const [backgroundData, setBackgroundData] = useState(null);
  const [backgroundState, setBackgroundState] = useState("loading");
  const [historyError, setHistoryError] = useState("");
  const [actionError, setActionError] = useState("");
  const [notice, setNotice] = useState("");

  const startLock = useRef(false);
  const backgroundVersion = useRef(0);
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

  const loadBackground = useCallback(async () => {
    const version = ++backgroundVersion.current;
    setBackgroundState("loading");
    try {
      const response = await fetch(API + "/background", {
        cache: "no-store", credentials: "same-origin", redirect: "error",
        signal: AbortSignal.timeout(20000),
      });
      const data = await response.json();
      if (!response.ok || !isTutorBackgroundStatus(data)) throw new Error("Background status unavailable.");
      if (version !== backgroundVersion.current) return null;
      setBackgroundData(data);
      setBackgroundState("ready");
      return data;
    } catch {
      if (version === backgroundVersion.current) {
        setBackgroundData(null);
        setBackgroundState("unavailable");
      }
      return null;
    }
  }, []);

  // Load verification history when the page opens.
  useEffect(() => {
    // Schedule the initial request outside the effect body.
    const timer = window.setTimeout(() => {
      loadHistory();
      loadBackground();
    }, 0);

    // Cancel scheduled loading and invalidate stale responses.
    return () => {
      window.clearTimeout(timer);
      requestVersion.current += 1;
      backgroundVersion.current += 1;
    };
  }, [loadHistory, loadBackground]);

  const identity = records.find(
    (record) => record.verification_type === "identity"
  );

  const approved = identity?.status === "verified";
  const displayRecords = [
    ...records.filter(record => record.verification_type === "identity"),
    ...(backgroundData?.verifications ?? []),
  ].sort((first, second) => Date.parse(second.submitted_at) - Date.parse(first.submitted_at));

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

      {/* Tutor application */}
      <TutorApplicationDraft />

      {/* Display actual verification records from the backend. */}
      <section className="panel p-6" aria-busy={loading || backgroundState === "loading"}>
        <h2 className="text-xl font-extrabold">
          Verification history
        </h2>

        {historyError && <p role="alert" className="mt-5 text-sm text-red-700">{historyError}</p>}
        {backgroundState === "unavailable" &&
          <p role="status" className="mt-5 text-sm text-[#71809a]">Background history is unavailable. Reload the page to retry.</p>}
        {(loading || backgroundState === "loading") ? (
          <p role="status" className="mt-5 text-sm text-[#71809a]">
            Loading verification history...
          </p>
        ) : !historyError && backgroundState === "ready" && displayRecords.length === 0 ? (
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
            {displayRecords.map((record) => (
              <div
                key={record.verification_type + "-" + record.id}
                className="flex flex-wrap items-center justify-between gap-3 py-4"
              >
                <div>
                  <p className="font-bold">
                    {record.verification_type === "identity"
                      ? "Identity verification"
                      : "Background verification (Manual)"}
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
