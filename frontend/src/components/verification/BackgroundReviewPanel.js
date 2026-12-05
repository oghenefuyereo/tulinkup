"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { AdminDashboardShell } from "@/components/AdminDashboardShell";

const API = "/api/admin/background-verifications";
const LABELS = {
  pending: "Pending", under_review: "Under review", verified: "Approved (sandbox)",
  rejected: "Rejected", requires_resubmission: "Resubmission required",
  revoked: "Revoked", expired: "Expired",
};
const ACTIONS = {
  pending: [["start-review", "Start review"]],
  under_review: [["approve", "Approve sandbox sample"], ["reject", "Reject"], ["resubmit", "Request resubmission"]],
  verified: [["revoke", "Revoke sandbox approval"]],
};
export default function BackgroundReviewPanel() {
  const [user, setUser] = useState(null);
  const [records, setRecords] = useState([]);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const auth = await fetch("/api/auth/me", { cache: "no-store", credentials: "same-origin" });
      const me = await auth.json();
      if (!auth.ok || me.user?.role !== "admin") {
        setUser(null);
        setRecords([]);
        setMessage("Administrator authentication required.");
        return;
      }
      setUser(me.user);
      const response = await fetch(API, { cache: "no-store", credentials: "same-origin",
        redirect: "error", signal: AbortSignal.timeout(20000) });
      const data = await response.json();
      if (!response.ok || data.success !== true || data.environment !== "test" || !Array.isArray(data.verifications)) {
        setRecords([]);
        setMessage("Background verification sandbox is unavailable.");
        return;
      }
      setRecords(data.verifications);
      setMessage("");
    } catch {
      setRecords([]);
      setMessage("Unable to load background requests.");
    } finally { setLoading(false); }
  }, []);
  useEffect(() => {
    const timer = window.setTimeout(load, 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  async function review(record, action, label) {
    if (lock.current || loading || record.environment !== "test") return;
    if (!window.confirm(label + " for sandbox request #" + record.id + "? No real badge will be granted.")) return;
    lock.current = true;
    setBusy(true);
    try {
      const response = await fetch(API + "/" + record.id + "/" + action, {
        method: "POST", credentials: "same-origin", cache: "no-store",
        redirect: "error", signal: AbortSignal.timeout(45000)
      });
      const data = await response.json();
      const success = response.ok && data.success === true && data.environment === "test";
      await load();
      if (!success) setMessage("Review not confirmed. Refresh before retrying.");
    } catch {
      await load();
      setMessage("Review outcome could not be confirmed.");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return (
    <AdminDashboardShell name={user?.fullName || "TuLinkUp administration"} activePage="background-verifications">
      <section className="panel p-6">
        <h1 className="text-2xl font-extrabold">Background verification</h1>
        <p className="mt-2 text-[#71809a]">Review manual and Certn simulation requests independently of identity verification.</p>
        <p className="mt-3 rounded-xl bg-[#edf1fa] p-3 text-sm text-[#173472]">
          Sandbox only. No real background reports or public verified badges. All decisions are recorded in audit history.
        </p>
        <button type="button" className="btn-secondary mt-4" onClick={load} disabled={loading || busy}>Refresh</button>
        {message && <p role="status" className="mt-4 text-sm text-[#173472]">{message}</p>}
        {loading ? <p className="mt-4">Loading requests...</p> : user && records.length === 0 && !message
          ? <p className="mt-4 text-[#71809a]">No sandbox background requests.</p> : null}
        {user && <div className="mt-5 space-y-4">
          {records.map(record => {
            const actions = [...(ACTIONS[record.status] || [])];
            if (record.status === "verified" && record.expires_at && Date.parse(record.expires_at) <= Date.now())
              actions.push(["expire", "Mark expired"]);
            return (
              <article key={record.id} className="rounded-xl border border-[#edf0f5] p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="font-bold">{record.tutor_name} · Request #{record.id}</h2>
                  <span className="rounded-full bg-[#edf1fa] px-3 py-1 text-xs font-bold text-[#26469b]">{LABELS[record.status] || record.status}</span>
                </div>
                <p className="mt-2 text-sm text-[#71809a]">{record.provider === "certn" ? "Certn simulation — built-in sample report" : "Manual — built-in sample document"} · Sandbox</p>
                <p className="mt-2 text-sm text-[#71809a]">Submitted {new Date(record.submitted_at).toLocaleString()}</p>
                <div className="mt-4 flex flex-wrap gap-2">
                  {actions.map(([action, label]) => <button key={action} type="button"
                    disabled={busy || loading} className="btn-secondary disabled:opacity-50"
                    onClick={() => review(record, action, label)}>{label}</button>)}
                </div>
                <details className="mt-4 text-sm">
                  <summary className="cursor-pointer font-bold">Audit history</summary>
                  <ul className="mt-2 space-y-1 text-[#71809a]">
                    {(record.events || []).map(event => <li key={event.id}>
                      {LABELS[event.new_status] || event.event_type} · {new Date(event.created_at).toLocaleString()}
                    </li>)}
                  </ul>
                </details>
              </article>
            );
          })}
        </div>}
      </section>
    </AdminDashboardShell>
  );
}
