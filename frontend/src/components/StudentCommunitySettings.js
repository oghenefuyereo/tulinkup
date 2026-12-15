"use client";

import { useEffect, useState } from "react";

const endpoint = "/api/profile/student/community";

const options = [
  {
    key: "discoverable",
    title: "Discoverable in Community",
    description:
      "Allow eligible Community members to discover your profile."
  },
  {
    key: "privateAccount",
    title: "Private account",
    description:
      "Restrict detailed Community profile information to approved followers."
  },
  {
    key: "shareAffiliations",
    title: "Share campus and program",
    description:
      "Allow discovery by your verified institution and academic program."
  }
];

export default function StudentCommunitySettings({ role = "student" }) {
  const visibleOptions = options.filter(
    option => role === "student" || option.key !== "shareAffiliations"
  );

  const [enabled, setEnabled] = useState(null);
  const [preferences, setPreferences] = useState(null);
  const [saved, setSaved] = useState(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    const controller = new AbortController();

    async function load() {
      try {
        const response = await fetch(endpoint, {
          cache: "no-store",
          signal: controller.signal
        });

        const data = await response.json();

        if (controller.signal.aborted) return;

        if (!response.ok || !data.success) {
          throw new Error(
            response.status === 403
              ? "An eligible, verified student or tutor account is required."
              : "Unable to load Community privacy settings."
          );
        }

        setEnabled(data.enabled === true);

        if (data.enabled === true) {
          setPreferences(data.preferences);
          setSaved(data.preferences);
        }
      } catch (err) {
        if (!controller.signal.aborted) {
          setError(err.message);
        }
      }
    }

    load();

    return () => controller.abort();
  }, [revision]);

  async function save() {
    if (!preferences || saving) return;

    setSaving(true);
    setError("");
    setNotice("");

    try {
      const response = await fetch(endpoint, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify(preferences),
        cache: "no-store"
      });

      const data = await response.json();

      if (!response.ok || !data.success) {
        throw new Error(
          "Unable to save your Community privacy settings."
        );
      }

      setPreferences(data.preferences);
      setSaved(data.preferences);
      setNotice("Community privacy settings saved.");
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  if (enabled === false) return null;

  if (!preferences && !error) return null;

  const changed = preferences && saved &&
    visibleOptions.some(
      option => preferences[option.key] !== saved[option.key]
    );

  return (
    <section className="panel min-w-0 p-5 sm:p-6">
      <h2 className="text-lg font-extrabold">
        Community privacy
      </h2>

      <p className="mt-2 text-sm leading-6 text-[#68758c]">
        Manage how students and tutors discover and follow you.
      </p>

      {preferences && (
        <>
          <fieldset
            disabled={saving}
            className="mt-4 divide-y divide-[#edf0f5]"
          >
            <legend className="sr-only">
              Community privacy preferences
            </legend>

            {visibleOptions.map(option => (
              <label
                key={option.key}
                className="flex cursor-pointer items-start justify-between gap-4 py-4"
              >
                <span className="min-w-0">
                  <span className="block text-sm font-bold">
                    {option.title}
                  </span>

                  <span className="mt-1 block text-sm leading-6 text-[#68758c]">
                    {option.description}
                  </span>
                </span>

                <input
                  type="checkbox"
                  checked={preferences[option.key]}
                  onChange={event => {
                    const checked = event.target.checked;

                    setPreferences(current => ({
                      ...current,
                      [option.key]: checked
                    }));

                    setNotice("");
                    setError("");
                  }}
                  className="mt-1 h-5 w-5 shrink-0 accent-[#26469b]"
                />
              </label>
            ))}
          </fieldset>

          <p className="mt-2 text-xs leading-5 text-[#68758c]">
            All follow requests require approval.
            {role === "student"
              ? " Your school email address is never displayed through Community."
              : " Community privacy settings do not change your tutor marketplace visibility."}
          </p>

          <button
            type="button"
            disabled={!changed || saving}
            onClick={save}
            className="mt-5 rounded-xl bg-[#26469b] px-5 py-3 text-sm font-bold text-white disabled:cursor-not-allowed disabled:opacity-50"
          >
            {saving ? "Saving..." : "Save privacy settings"}
          </button>
        </>
      )}

      {error && (
        <div role="alert" className="mt-4 text-sm text-red-700">
          {error}

          {!preferences && (
            <button
              type="button"
              className="ml-2 font-bold underline"
              onClick={() => {
                setError("");
                setRevision(current => current + 1);
              }}
            >
              Try again
            </button>
          )}
        </div>
      )}

      {notice && (
        <p role="status" className="mt-4 text-sm font-semibold text-green-700">
          {notice}
        </p>
      )}
    </section>
  );
}
