"use client";

import { useEffect, useState } from "react";

const API_PATH = "/api/profile/student/presence";

export default function StudentPresenceSettings() {
  const [sharing, setSharing] = useState(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();

    async function load() {
      try {
        const response = await fetch(API_PATH, {
          cache: "no-store",
          signal: controller.signal,
        });

        const result = await response.json();

        if (
          !response.ok ||
          result.success !== true ||
          typeof result.sharePresence !== "boolean"
        ) {
          throw new Error("Preference unavailable.");
        }

        setSharing(result.sharePresence);
        setError("");
      } catch {
        if (!controller.signal.aborted) {
          setSharing(null);
          setError("Unable to load your presence preference.");
        }
      }
    }

    load();

    return () => controller.abort();
  }, [attempt]);

  async function toggle() {
    if (saving || sharing === null) return;

    setSaving(true);
    setError("");
    setNotice("");

    try {
      const response = await fetch(API_PATH, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          sharePresence: !sharing,
        }),
        signal: AbortSignal.timeout(15000),
      });

      const result = await response.json();

      if (
        !response.ok ||
        result.success !== true ||
        typeof result.sharePresence !== "boolean"
      ) {
        throw new Error("Update unavailable.");
      }

      setSharing(result.sharePresence);
      setNotice("Preference saved.");
    } catch {
      setSharing(null);
      setError(
        "Unable to confirm your preference. Reload the setting."
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="mt-4 rounded-xl border border-[#dce3ee] bg-[#f7f9fd] p-4">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="text-sm font-bold">
            Share my activity status
          </p>

          <p className="mt-2 text-sm leading-6 text-[#68758c]">
            Allow authorized messaging contacts to see when
            you are online, offline or in a session.
          </p>
        </div>

        <button
          type="button"
          role="switch"
          aria-label="Share my activity status"
          aria-checked={sharing === true}
          disabled={saving || sharing === null}
          onClick={toggle}
          className={`relative h-6 w-11 shrink-0 rounded-full transition-colors
            disabled:opacity-50 ${
              sharing ? "bg-[#26469b]" : "bg-[#a4afc0]"
            }`}
        >
          <span
            className={`absolute left-1 top-1 h-4 w-4 rounded-full
              bg-white transition-transform ${
                sharing ? "translate-x-5" : ""
              }`}
          />
        </button>
      </div>

      <p className="mt-3 text-xs text-[#68758c]">
        {saving
          ? "Saving..."
          : sharing === null
            ? "Status sharing preference unavailable"
            : sharing
              ? "Activity visible to authorized contacts"
              : "Activity hidden"}
      </p>

      {notice && (
        <p role="status" className="mt-2 text-xs text-[#118447]">
          {notice}
        </p>
      )}

      {error && (
        <div className="mt-2">
          <p role="alert" className="text-xs text-red-700">
            {error}
          </p>

          <button
            type="button"
            onClick={() => setAttempt(value => value + 1)}
            className="mt-2 text-xs font-bold text-[#26469b]"
          >
            Reload setting
          </button>
        </div>
      )}
    </div>
  );
}
