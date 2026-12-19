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
export default function TutorApplicationDraft({onChanged, courseOnly = false} = {}) {
  const [step, setStep] = useState(0);
  const [open, setOpen] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [applicationStatus, setApplicationStatus] = useState("loading");
  const [profileApproval, setProfileApproval] = useState(null);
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
        if (!response.ok || data.success !== true || data.environment !== "live") throw new Error("Unavailable");
        if (controller.signal.aborted) return;
        const a = data.application;
        if (a && (a.environment !== "live" || !Number.isSafeInteger(a.write_version) || a.write_version < 1)) throw new Error("Invalid version");
        version.current = a ? a.write_version : 0;
        if (a) {
          const restored = keys.map(key => a.answers[key] || "");
          setAnswers(restored);
          setDeclared(a.declared === true);
          const missing = restored.findIndex(answer => !answer.trim());
          setStep(missing === -1 ? 5 : missing);
        }
        if (!a) {
          setAnswers(Array(5).fill(""));
          setDeclared(false);
          setStep(0);
        }
        setProfileApproval(data.profileApproval);
        setApplicationStatus(a?.status || "pending");
        setState(a && a.status !== "draft" ? "readonly" : "ready");
      } catch {
        if (!controller.signal.aborted) setState("unavailable");
      }
    }
    void load();
    return () => controller.abort();
  }, [attempt]);
  useEffect(() => {
    if (state !== "readonly") return;

    const controller = new AbortController();
    let checking = false;

    async function syncApproval() {
      if (checking || controller.signal.aborted) return;
      checking = true;

      try {
        const response = await fetch("/api/tutor-applications/me", {
          cache: "no-store",
          signal: controller.signal
        });
        const data = await response.json();

        if (!response.ok || data.success !== true ||
            data.environment !== "live" ||
            (data.profileApproval !== null &&
             !["pending","approved","rejected"].includes(data.profileApproval))) {
          throw new Error("Approval status unavailable");
        }

        if (!controller.signal.aborted) {
          setProfileApproval(data.profileApproval);
        }
      } catch {
        if (!controller.signal.aborted) {
          setProfileApproval("unknown");
        }
      } finally {
        checking = false;
      }
    }

    void syncApproval();
    const timer = window.setInterval(syncApproval, 30000);
    window.addEventListener("focus", syncApproval);

    return () => {
      controller.abort();
      window.clearInterval(timer);
      window.removeEventListener("focus", syncApproval);
    };
  }, [state]);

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
      if (!response.ok || data.success !== true || data.environment !== "live" || data.application?.environment !== "live" || data.application?.status !== (submitting ? "submitted" : "draft")) throw new Error("Save failed");
      if (!Number.isSafeInteger(data.application.write_version) || data.application.write_version < 1) throw new Error("Invalid version");
      version.current = data.application.write_version;
      setApplicationStatus(data.application.status);
      void onChanged?.();
      if (submitting) {
        setAnswers(keys.map(key => data.application.answers[key] || ""));
        setDeclared(data.application.declared === true);
        setState("readonly");
        setOpen(false);
      }
      setMessage(submitting ? "Your application has been submitted for administrative review." : "Your application draft has been saved.");
    } catch {
      setState("unavailable");
      setMessage("Request could not be confirmed. Refresh application status to retrieve the latest application before retrying.");
    } finally { lock.current = false; setBusy(false); }
  }
  const statusLabels = {
    loading: "Loading",
    pending: "Pending",
    draft: "In progress",
    submitted: "Submitted",
    under_review: "Under review",
    information_required: "More information required",
    resubmitted: "Resubmitted",
    rejected: "Not accepted",
    superseded: "Superseded"
  };

  const submitted = ["submitted", "resubmitted", "under_review"].includes(applicationStatus);

  const approved =
    state === "readonly" && submitted && profileApproval === "approved";

  const rejected =
    state === "readonly" && submitted && profileApproval === "rejected";

  const statusLabel = state === "unavailable"
    ? "Unavailable"
    : approved ? "Approved"
    : rejected ? "Rejected"
    : statusLabels[applicationStatus] || "Status unavailable";

  const badgeClass = state === "unavailable"
    ? "bg-slate-100 text-slate-700"
    : rejected || applicationStatus === "rejected"
      ? "bg-red-100 text-red-700"
      : approved || submitted
        ? "bg-emerald-100 text-emerald-700"
        : "bg-amber-100 text-amber-800";

  function refreshApplication() {
    setOpen(false);
    setMessage("");
    setState("loading");
    setApplicationStatus("loading");
    setAttempt(value => value + 1);
  }

  return (
    <section className="panel space-y-5 p-5 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-xl font-extrabold text-[#173472]">
          {courseOnly ? "Educator application" : "Tutor application"}
        </h2>

        <span role="status"
          className={`rounded-full px-3 py-1 text-sm font-semibold ${badgeClass}`}>
          {statusLabel}
        </span>
      </div>

      {state === "loading" ? (
        <p role="status" className="text-sm text-slate-600">
          Loading application status...
        </p>
      ) : state === "unavailable" ? (
        <div className="space-y-3">
          <p role="status" className="text-sm text-slate-600">
            Application status is unavailable. Refresh to try again.
          </p>
          {message && <p role="status">{message}</p>}
          <button type="button" className="btn-secondary"
            onClick={refreshApplication}>
            Refresh application status
          </button>
        </div>
      ) : state === "readonly" ? (
        <>
          {approved ? (
            <div className="flex items-start gap-3 rounded-xl border border-emerald-200 bg-emerald-50 p-5">
              <span aria-hidden="true"
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-emerald-600 text-xl font-bold text-white">
                ✓
              </span>
              <div>
                <h3 className="font-bold text-emerald-800">
                  {courseOnly ? "Your course authoring access has been approved." : "Congratulations! Your tutor profile has been approved."}
                </h3>
                <p className="mt-2 text-sm text-emerald-700">
                  {courseOnly ? "You can create courses. Tutoring remains separately restricted." : "The TuLinkUp administration team has approved your tutor profile."}
                </p>
              </div>
            </div>
          ) : rejected ? (
            <div className="rounded-xl border border-red-200 bg-red-50 p-5">
              <h3 className="font-bold text-red-800">
                {courseOnly ? "Your course authoring access has not been approved." : "Your tutor profile has not been approved."}
              </h3>
              <p className="mt-2 text-sm text-red-700">
                Review your notifications or contact the administration team for more information.
              </p>
            </div>
          ) : submitted ? (
            <>
              <div className="flex items-start gap-3 rounded-xl border border-emerald-200 bg-emerald-50 p-4">
                <span aria-hidden="true"
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-emerald-600 text-xl font-bold text-white">
                  ✓
                </span>

                <div>
                  <h3 className="font-bold text-emerald-800">
                    Application successfully submitted
                  </h3>
                  <p className="mt-1 text-sm text-emerald-700">
                    The TuLinkUp administration team will review your application.
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-3 border-b border-slate-200 pb-5">
                <span aria-hidden="true"
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-slate-100 text-slate-600">
                  ◷
                </span>
                <div>
                  <h3 className="font-bold text-[#173472]">
                    {profileApproval === "unknown" ? "Approval status unavailable" : applicationStatus === "under_review"
                      ? "Application under review"
                      : "Awaiting administrator review"}
                  </h3>
                  <p className="mt-1 text-sm text-slate-600">
                    {courseOnly ? "Course authoring requires administrative approval." : "Tutor approval is a separate decision."}
                  </p>
                </div>
              </div>
            </>
          ) : (
            <p className="rounded-xl bg-slate-50 p-4 text-sm text-slate-700">
              Your application status is {statusLabel.toLowerCase()}.
            </p>
          )}

          <button type="button"
            className="btn-secondary w-full"
            aria-expanded={open}
            aria-controls="submitted-application"
            onClick={() => setOpen(value => !value)}>
            {open ? "Close application" : "View submitted application"}
          </button>

          {open && (
            <div id="submitted-application"
              className="space-y-4 rounded-xl border border-slate-200 p-4">
              <h3 className="text-lg font-bold text-[#173472]">
                Submitted answers
              </h3>

              {questions.map((question, index) => (
                <div key={keys[index]} className="border-b border-slate-100 pb-4">
                  <h4 className="font-semibold">{question}</h4>
                  <p className="mt-2 whitespace-pre-wrap break-words text-sm text-slate-600">
                    {answers[index]}
                  </p>
                </div>
              ))}

              <p className="text-sm font-medium text-slate-700">
                Applicant declaration: {declared ? "Accepted" : "Not accepted"}
              </p>
            </div>
          )}

          <button type="button"
            className="text-sm font-semibold text-[#26469b] underline-offset-4 hover:underline"
            onClick={refreshApplication}>
            Refresh application status
          </button>
        </>
      ) : (
        <>
          <p className="text-sm text-slate-600">
            Complete a brief interview to help our team understand
            your teaching experience, qualifications and approach to tutoring.
          </p>

          <div className="rounded-xl border border-slate-200 p-4 sm:p-5">
            <h3 className="mb-4 font-bold">Application requirements</h3>

            <ul className="space-y-3 text-sm text-slate-600">
              {[
                "Teaching experience and qualifications",
                "Motivation for becoming a tutor",
                "Teaching approach",
                "Professional boundaries",
                "Student safety",
                "Applicant declaration"
              ].map(item => (
                <li key={item} className="flex items-center gap-3">
                  <span aria-hidden="true"
                    className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-[#26469b] text-xs font-bold text-[#26469b]">
                    ✓
                  </span>
                  {item}
                </li>
              ))}
            </ul>
          </div>

          <p className="text-sm text-slate-600">
            No background check documents are required. Your application
            will be reviewed by the TuLinkUp administration team.
          </p>

          <button type="button"
            className="btn-primary w-full disabled:opacity-50"
            disabled={busy}
            aria-expanded={open}
            aria-controls="tutor-application-interview"
            onClick={() => setOpen(value => !value)}>
            {open ? "Close interview" :
              applicationStatus === "draft"
                ? "Continue application"
                : "Start tutor application"}
          </button>

          {message && <p role="status" className="text-sm text-slate-600">{message}</p>}

          {open && (
            <div id="tutor-application-interview"
              className="space-y-5 border-t border-slate-200 pt-5">

              <p className="text-sm font-bold text-[#26469b]">
                Step {step + 1} of 6
              </p>

              <progress className="h-2 w-full accent-[#26469b]"
                value={step + 1} max={6}
                aria-label="Interview progress" />

              <h3 className="text-xl font-extrabold text-[#173472]">
                Brief tutor interview
              </h3>

              <p className="text-sm text-slate-600">
                Provide accurate answers. Do not include identification
                documents or private information about students.
              </p>

              {step < 5 ? (
                <div key={step} className="space-y-2">
                  <label htmlFor="interview-answer" className="block font-bold">
                    {questions[step]}
                  </label>

                  <textarea id="interview-answer" rows={5}
                    disabled={busy} maxLength={2000}
                    placeholder="Enter your answer..."
                    className="w-full rounded-xl border border-slate-200 p-3"
                    value={answers[step]}
                    onChange={event => {
                      const value = event.target.value;
                      setAnswers(previous => previous.map(
                        (answer, index) => index === step ? value : answer
                      ));
                    }} />

                  <p className="text-xs text-slate-500">
                    {answers[step].length}/2000
                  </p>
                </div>
              ) : (
                <label className="flex items-start gap-3">
                  <input type="checkbox" disabled={busy}
                    checked={declared}
                    onChange={event => setDeclared(event.target.checked)} />
                  I confirm that my answers are accurate.
                </label>
              )}

              <button type="button"
                className="btn-secondary disabled:opacity-50"
                disabled={busy}
                onClick={() => void saveDraft(false)}>
                {busy ? "Saving..." : "Save draft"}
              </button>

              <div className="flex flex-wrap justify-between gap-3 border-t border-slate-200 pt-4">
                <button type="button"
                  className="btn-secondary disabled:opacity-50"
                  disabled={busy || step === 0}
                  onClick={() => setStep(previous => Math.max(0, previous - 1))}>
                  Previous
                </button>

                {step < 5 ? (
                  <button type="button"
                    className="btn-primary disabled:opacity-50"
                    disabled={busy || !answers[step].trim()}
                    onClick={() => setStep(previous => Math.min(5, previous + 1))}>
                    Continue
                  </button>
                ) : (
                  <button type="button"
                    className="btn-primary disabled:opacity-50"
                    disabled={busy || !declared || answers.some(answer => !answer.trim())}
                    onClick={() => void saveDraft(true)}>
                    {busy ? "Submitting..." : "Submit application"}
                  </button>
                )}
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
}
