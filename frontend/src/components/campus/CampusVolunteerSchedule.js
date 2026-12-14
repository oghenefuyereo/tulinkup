"use client";

import { useEffect, useState } from "react";

const API = "/api/profile/campus/volunteer-schedule";
const days = ["Monday", "Tuesday", "Wednesday", "Thursday",
  "Friday", "Saturday", "Sunday"];
const times = Array.from({ length: 49 }, (_, i) => i * 30);

function label(minutes) {
  if (minutes === 1440) return "12:00 AM (next day)";
  const hour = Math.floor(minutes / 60);
  return `${hour % 12 || 12}:${String(minutes % 60).padStart(2, "0")} ${hour >= 12 ? "PM" : "AM"}`;
}

function makeDraft(schedule) {
  return {
    timeZone: schedule.timeZone ||
      Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
    revision: schedule.revision,
    windows: schedule.windows.map(window => ({
      ...window, localId: crypto.randomUUID()
    }))
  };
}

export default function CampusVolunteerSchedule() {
  const [draft, setDraft] = useState(null);
  const [status, setStatus] = useState("loading");
  const [refresh, setRefresh] = useState(0);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    const controller = new AbortController();

    async function load() {
      try {
        const response = await fetch(API, {
          cache: "no-store",
          credentials: "same-origin",
          signal: controller.signal
        });
        const data = await response.json();

        if (controller.signal.aborted) return;

        if (!response.ok || data.success !== true) {
          throw new Error(data.message || "Unable to load availability.");
        }

        if (!data.eligible) {
          setStatus("ineligible");
          return;
        }

        setDraft(makeDraft(data.schedule));
        setDirty(false);
        setError("");
        setStatus("ready");
      } catch (err) {
        if (!controller.signal.aborted) {
          setError(err.message);
          setStatus("error");
        }
      }
    }

    void load();
    return () => controller.abort();
  }, [refresh]);

  function edit(update) {
    setDraft(update);
    setDirty(true);
    setNotice("");
    setError("");
  }

  function reload() {
    if (dirty && !window.confirm("Discard unsaved changes?")) return;
    setStatus("loading");
    setNotice("");
    setError("");
    setRefresh(value => value + 1);
  }

  function addHours(day) {
    if (draft.windows.length >= 70) {
      setError("Availability period limit reached.");
      return;
    }

    const starts = [
      ...times.filter(t => t >= 540 && t < 1440),
      ...times.filter(t => t < 540)
    ];

    const start = starts.find(t =>
      !draft.windows.some(w =>
        w.day === day &&
        w.startMinute < t + 30 &&
        w.endMinute > t
      )
    );

    if (start === undefined) {
      setError("No remaining availability periods for this day.");
      return;
    }

    const entry = {
      localId: crypto.randomUUID(),
      day,
      startMinute: start,
      endMinute: start + 30
    };

    edit(previous => ({
      ...previous,
      windows: [...previous.windows, entry]
    }));
  }

  async function save(event) {
    event.preventDefault();
    if (saving || !draft || !dirty) return;

    setSaving(true);
    setError("");
    setNotice("");

    try {
      const response = await fetch(API, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          timeZone: draft.timeZone,
          expectedRevision: draft.revision,
          windows: draft.windows.map(
            ({ day, startMinute, endMinute }) =>
              ({ day, startMinute, endMinute })
          )
        })
      });

      const data = await response.json();

      if (!response.ok || data.success !== true) {
        throw new Error(data.message || "Unable to save availability.");
      }

      setDraft(makeDraft(data.schedule));
      setDirty(false);
      setNotice("Your volunteer availability has been saved.");
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  if (status === "ineligible") return null;

  if (status === "loading") {
    return <p role="status">Loading volunteer availability...</p>;
  }

  if (status === "error") {
    return (
      <div className="rounded-xl border p-4">
        <p role="alert" className="text-sm text-red-700">{error}</p>
        <button type="button" onClick={reload}
          className="text-sm font-bold text-[#26469b]">
          Try again
        </button>
      </div>
    );
  }

  if (!draft) return null;

  const zones = [...new Set([
    "UTC", draft.timeZone,
    ...(typeof Intl.supportedValuesOf === "function"
      ? Intl.supportedValuesOf("timeZone")
      : ["America/Toronto", "Africa/Lagos", "America/New_York"])
  ])].sort();

  return (
    <section className="space-y-4 rounded-2xl border border-[#e3e7ef] bg-white p-5">
      <h2 className="text-xl font-extrabold text-[#173472]">
        My volunteer availability
      </h2>
      <p className="text-sm text-slate-600">
        Set your recurring weekly hours for free campus tutoring.
      </p>

      <form onSubmit={save} className="space-y-4">
        <fieldset disabled={saving} className="space-y-4">
          <label className="block text-sm font-semibold">
            Time zone
            <select value={draft.timeZone}
              className="mt-2 block w-full rounded-xl border p-3"
              onChange={e => edit(p => ({
                ...p, timeZone: e.target.value
              }))}>
              {zones.map(zone => (
                <option key={zone} value={zone}>{zone}</option>
              ))}
            </select>
          </label>

          {days.map((name, index) => {
            const day = index + 1;
            const windows = draft.windows.filter(w => w.day === day);

            return (
              <div key={day} className="space-y-3 border-t pt-3">
                <div className="flex justify-between">
                  <strong>{name}</strong>
                  <button type="button" onClick={() => addHours(day)}
                    className="text-sm font-bold text-[#26469b]">
                    + Add hours
                  </button>
                </div>

                {!windows.length && (
                  <p className="text-sm text-slate-500">Unavailable</p>
                )}

                {windows.map(w => (
                  <div key={w.localId}
                    className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
                    {["startMinute", "endMinute"].map(field => (
                      <label key={field} className="text-xs text-slate-600">
                        {field === "startMinute" ? "From" : "Until"}
                        <select value={w[field]}
                          className="mt-1 block w-full rounded-xl border p-2"
                          onChange={e => edit(p => ({
                            ...p,
                            windows: p.windows.map(item =>
                              item.localId === w.localId
                                ? { ...item, [field]: Number(e.target.value) }
                                : item)
                          }))}>
                          {(field === "startMinute"
                            ? times.slice(0, -1)
                            : times.slice(1)).map(t => (
                              <option key={t} value={t}>{label(t)}</option>
                            ))}
                        </select>
                      </label>
                    ))}

                    <button type="button"
                      className="self-end p-2 text-sm font-bold text-red-700"
                      onClick={() => edit(p => ({
                        ...p,
                        windows: p.windows.filter(
                          item => item.localId !== w.localId
                        )
                      }))}>
                      Remove
                    </button>
                  </div>
                ))}
              </div>
            );
          })}
        </fieldset>

        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
        {notice && <p role="status" className="text-sm text-emerald-700">{notice}</p>}

        <div className="flex flex-wrap gap-3">
          <button type="submit" disabled={saving || !dirty}
            className="rounded-xl bg-[#26469b] px-5 py-3 text-sm font-bold text-white disabled:opacity-50">
            {saving ? "Saving..." : "Save availability"}
          </button>
          <button type="button" disabled={saving} onClick={reload}
            className="text-sm font-semibold text-[#26469b]">
            Reload saved schedule
          </button>
        </div>
      </form>
    </section>
  );
}
