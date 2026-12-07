"use client";
import { useEffect, useRef, useState } from "react";
const keys = ["experience", "motivation", "teachingApproach", "professionalBoundaries", "safeguarding"];
const questions = [
  "Describe your teaching experience and qualifications.",
  "Why do you want to teach on TuLinkUp?",
  "How would you help a student understand a difficult concept?",
  "How would you maintain professional boundaries with students?",
  "How would you respond to a student safety concern?"
];
export default function TutorApplicationDraft() {
  const [step, setStep] = useState(0);
  const [answers, setAnswers] = useState(Array(5).fill(""));
  const [declared, setDeclared] = useState(false);
  const [state, setState] = useState("loading");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const version = useRef(0);
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch("/api/tutor-applications/me", {cache: "no-store", signal: controller.signal});
        const data = await response.json();
        if (!response.ok || data.success !== true) throw new Error("Unavailable");
        if (controller.signal.aborted) return;
        const a = data.application;
        if (a && (!Number.isSafeInteger(a.write_version) || a.write_version < 1)) throw new Error("Invalid version");
        version.current = a ? a.write_version : 0;
        if (a) {
          const restored = keys.map(key => a.answers[key] || "");
          setAnswers(restored);
          setDeclared(a.declared === true);
          const missing = restored.findIndex(answer => !answer.trim());
          setStep(missing === -1 ? 5 : missing);
        }
        setState(a && a.status !== "draft" ? "readonly" : "ready");
      } catch {
        if (!controller.signal.aborted) setState("unavailable");
      }
    }
    void load();
    return () => controller.abort();
  }, []);
  async function saveDraft(submitting = false) {
    if (lock.current || state !== "ready") return;
    if (submitting && (!declared || answers.some(answer => !answer.trim()))) return;
    lock.current = true;
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch(submitting ? "/api/tutor-applications/submit" : "/api/tutor-applications/draft", {
        method: submitting ? "POST" : "PUT", headers: {"Content-Type": "application/json"},
        body: JSON.stringify({answers: Object.fromEntries(keys.map((key, i) => [key, answers[i]])), declared, expectedVersion: version.current}),
        signal: AbortSignal.timeout(20000)
      });
      const data = await response.json();
      if (!response.ok || data.success !== true || data.application?.status !== (submitting ? "submitted" : "draft")) throw new Error("Save failed");
      if (!Number.isSafeInteger(data.application.write_version) || data.application.write_version < 1) throw new Error("Invalid version");
      version.current = data.application.write_version;
      if (submitting) setState("readonly");
      setMessage(submitting ? "Sandbox interview submitted for review. This does not grant tutor approval." : "Sandbox draft saved.");
    } catch {
      setState("unavailable");
      setMessage("Request could not be confirmed. Reopen the interview to retrieve the latest application before retrying.");
    } finally { lock.current = false; setBusy(false); }
  }
  return (
    <section className="panel space-y-5 p-5 sm:p-6">
      <p className="text-sm font-bold text-[#26469b]">Step {step + 1} of 6</p>
      <progress className="h-2 w-full accent-[#26469b]" value={step + 1} max={6} aria-label="Interview progress" />
      <h2 className="text-2xl font-extrabold text-[#173472]">Brief tutor interview</h2>
      <p className="text-sm text-slate-600">Help us understand your teaching experience and approach.</p>
      <p className="text-xs text-slate-500">Sandbox only. Use fictional answers. Do not enter personal or sensitive information.</p>
      {state === "loading" && <p role="status">Loading saved interview…</p>}
      {state === "unavailable" && <p role="status">Application storage unavailable. Reopen the interview to retry.</p>}
      {state === "readonly" && <p role="status">This application is read-only.</p>}
      {message && <p role="status">{message}</p>}
      {step < 5 ? (
        <div key={step} className="space-y-2">
          <label htmlFor="interview-answer" className="block font-bold">{questions[step]}</label>
          <textarea id="interview-answer" rows={5} disabled={busy || state !== "ready"} maxLength={2000} placeholder="Enter your answer..." className="w-full rounded-xl border border-slate-200 p-3" value={answers[step]} onChange={event => { const value = event.target.value; setAnswers(previous => previous.map((answer, index) => index === step ? value : answer)); }} />
          <p className="text-xs text-slate-500">{answers[step].length}/2000</p>
        </div>
      ) : (
        <label className="flex items-start gap-3"><input type="checkbox" disabled={busy || state !== "ready"} checked={declared} onChange={event => setDeclared(event.target.checked)} />I confirm that my answers are accurate.</label>
      )}
      <button type="button" className="btn-secondary disabled:opacity-50" disabled={busy || state !== "ready"} onClick={() => void saveDraft(false)}>{busy ? "Saving…" : "Save draft"}</button>
      <div className="flex flex-wrap justify-between gap-3 border-t border-slate-200 pt-4">
        <button type="button" className="btn-secondary disabled:opacity-50" disabled={busy || step === 0} onClick={() => setStep(previous => Math.max(0, previous - 1))}>Previous</button>
        {step < 5 ? <button type="button" className="btn-primary disabled:opacity-50" disabled={busy || !answers[step].trim()} onClick={() => setStep(previous => Math.min(5, previous + 1))}>Continue</button> : <button type="button" className="btn-primary disabled:opacity-50" disabled={busy || state !== "ready" || !declared || answers.some(answer => !answer.trim())} onClick={() => void saveDraft(true)}>Submit sandbox application</button>}
      </div>
    </section>
  );
}
