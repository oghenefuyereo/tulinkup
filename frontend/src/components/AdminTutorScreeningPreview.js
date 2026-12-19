"use client";
import AdminTutorPrivateNotes from "./AdminTutorPrivateNotes";
import AdminTutorIdentityReview from "./AdminTutorIdentityReview";
import { useEffect, useState } from "react";
import Image from "next/image";
import AdminTutorProfessionalProfile from "./AdminTutorProfessionalProfile";

export default function AdminTutorScreeningPreview({
  tutor,
  onClose,
  canRequestInformation = false,
  canDecide = false,
  decisionBusy = false,
  onDecision,
  children
}) {
  const [result,setResult]=useState(null);
  const [profileResult,setProfileResult]=useState(null);
  const [failedImage,setFailedImage]=useState(null);

  useEffect(() => {
    const controller = new AbortController();
    const id = tutor.id;

    async function loadProfile() {
      try {
        const response = await fetch(
          "/api/admin/tutor-profile-review/" + encodeURIComponent(id),
          {
            cache: "no-store",
            signal: controller.signal
          }
        );

        const data = response.ok ? await response.json() : null;

        if (!controller.signal.aborted) {
          setProfileResult({
            id,
            status: response.status,
            profile: data?.profile
          });
        }
      } catch {
        if (!controller.signal.aborted) {
          setProfileResult({id,status:503});
        }
      }
    }

    void loadProfile();

    return () => controller.abort();
  }, [tutor.id]);
  useEffect(()=>{
    const controller=new AbortController();
    const id=tutor.id;
    async function load(){
      try {
        const res=await fetch("/api/admin/tutor-applications/by-tutor/"+encodeURIComponent(id),{cache:"no-store",signal:controller.signal});
        const data=res.ok?await res.json():null;
        if(!controller.signal.aborted) setResult({id,status:res.status,application:data?.application});
      } catch { if(!controller.signal.aborted) setResult({id,status:503}); }
    }
    void load();
    return ()=>controller.abort();
  },[tutor.id]);
  const current=result?.id===tutor.id?result:null;

  const profile = profileResult?.id === tutor.id &&
    profileResult.status === 200
      ? profileResult.profile
      : null;

  const imageUrl = profile?.profile_image_url;

  const initials = String(tutor.fullName || "Tutor")
    .trim()
    .split(/\s+/)
    .slice(0,2)
    .map(name => name[0]?.toUpperCase() || "")
    .join("");

  const approval = profile?.approval_status || tutor.approvalStatus;

  const statusClasses = {
    approved: "bg-emerald-50 text-emerald-700",
    pending: "bg-amber-50 text-amber-700",
    rejected: "bg-red-50 text-red-700"
  };

  const eligible =
    canDecide &&
    tutor.accountStatus === "active" &&
    tutor.hasProfile &&
    typeof tutor.profileId === "string" &&
    /^[1-9][0-9]{0,18}$/.test(tutor.profileId) &&
    ["pending", "approved", "rejected"].includes(tutor.approvalStatus);

  const hasSubmittedInterview =
    current?.status === 200 && Boolean(current.application);

  const reviewAvailable =
    hasSubmittedInterview || current?.status === 404;
  const questions={experience:"Experience and qualifications",motivation:"Why do you want to teach on TuLinkUp?",teachingApproach:"Teaching approach",professionalBoundaries:"Professional boundaries",safeguarding:"Safeguarding"};
  const sections = ["Professional profile", "Brief tutor interview", ...(tutor.educatorApplicant ? [] : ["Didit identity verification"]), "Private review notes and history"];
  return (
    <section className="panel mt-6 p-6" aria-labelledby="screening-title">
      <div className="flex flex-wrap items-start justify-between gap-4">

        <div className="flex min-w-0 items-center gap-4">

          {imageUrl && imageUrl !== failedImage ? (
            <a
              href={imageUrl}
              target="_blank"
              rel="noopener noreferrer"
              title="View full-size profile picture"
              className="shrink-0"
            >
              <Image
                src={imageUrl}
                width={80}
                height={80}
                unoptimized
                referrerPolicy="no-referrer"
                alt={"Profile picture of " + tutor.fullName}
                onError={() => setFailedImage(imageUrl)}
                className="h-20 w-20 rounded-full border-2 border-slate-200 object-cover"
              />
            </a>
          ) : (
            <div className="flex h-20 w-20 shrink-0 items-center justify-center rounded-full bg-[#eaf0ff] text-2xl font-extrabold text-[#26469b]">
              {initials}
            </div>
          )}

          <div className="min-w-0 space-y-1">
            <p className="text-xs font-bold uppercase tracking-wide text-slate-500">
              Review application
            </p>

            <h2 id="screening-title"
              className="break-words text-xl font-extrabold text-[#173472]">
              {tutor.fullName}{tutor.educatorApplicant && <span className="block text-sm">Course authoring only · learner account</span>}
            </h2>

            {profile?.title && (
              <p className="text-sm font-medium text-slate-700">
                {profile.title}
              </p>
            )}

            {profile?.location && (
              <p className="text-sm text-slate-500">
                {profile.location}
              </p>
            )}

            <span className={
              "inline-block rounded-full px-3 py-1 text-xs font-semibold capitalize " +
              (statusClasses[approval] || "bg-slate-100 text-slate-600")
            }>
              {approval || "No profile"}
            </span>
          </div>
        </div>

        <button type="button"
          className="btn-secondary disabled:opacity-50"
          disabled={decisionBusy}
          onClick={onClose}>
          Close review
        </button>

      </div>
      <p className="mt-3 text-sm text-slate-600">{tutor.educatorApplicant ? "Review the submitted course educator profile and interview. This decision does not verify identity or grant tutoring access." : "Review the tutor’s professional profile, submitted interview and independent verification records."}</p>
      <div className="mt-5 grid gap-3">
        {sections.map(section => <details key={section}
          className="group overflow-hidden rounded-xl border border-slate-200">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-3 p-4 font-bold text-[#173472] hover:bg-slate-50 [&::-webkit-details-marker]:hidden">
            <span>{section}</span>
            <svg aria-hidden="true" width="20" height="20"
              viewBox="0 0 24 24" fill="none"
              stroke="currentColor" strokeWidth="2"
              strokeLinecap="round" strokeLinejoin="round"
              className="shrink-0 transition-transform group-open:rotate-180">
              <path d="m6 9 6 6 6-6" />
            </svg>
          </summary>

          <div className="space-y-3 border-t border-slate-200 p-4">{section==="Didit identity verification" ? <AdminTutorIdentityReview tutorId={tutor.id}/> : section==="Private review notes and history" ? <AdminTutorPrivateNotes key={current?.application?.id||tutor.id} application={current?.application}/> : section==="Professional profile" ? <AdminTutorProfessionalProfile tutorId={tutor.id} result={profileResult}/> : section!=="Brief tutor interview" ? <p className="mt-1 text-sm text-slate-500">Not connected yet</p> : !current ? <p role="status">Loading interview...</p> : current.status===200 && current.application ? <div className="mt-3 space-y-3"><p>Revision {current.application.revision} · {current.application.status}</p><p>Submitted: {new Date(current.application.submitted_at).toLocaleString()}</p>{Object.entries(questions).map(([key,label])=><div key={key}><h4 className="font-semibold">{label}</h4><p className="whitespace-pre-wrap break-words">{current.application.answers[key]}</p></div>)}<p>Applicant declaration: Accepted</p></div> : <p role="status">{current.status===404?"No submitted interview found.":[401,403].includes(current.status)?"Review access denied. Sign in again if required.":"Interview review unavailable."}</p>}</div></details>)}
      </div>
      <div className="mt-6 space-y-4 border-t border-slate-200 pt-5">
        <h3 className="text-lg font-extrabold text-[#173472]">
          Application decision
        </h3>

        <p className="text-sm text-slate-600">
          Current profile approval:
          {" "}
          <strong className="capitalize">{tutor.approvalStatus || "No profile"}</strong>
        </p>

        {canRequestInformation && (
          <p className="text-sm text-slate-500">
            Additional information requests are not available yet.
          </p>
        )}

        {!canDecide ? (
          <p className="text-sm text-slate-500">
            You have permission to review this application, but not to make approval decisions.
          </p>
        ) : !eligible ? (
          <p className="text-sm text-slate-500">
            This tutor account is not currently eligible for an approval status change.
          </p>
        ) : (
          <>
            {!hasSubmittedInterview && (
              <p role="status" className="text-sm text-slate-600">
                No submitted interview is available. Review the available profile information before making a decision.
              </p>
            )}

            <div className="flex flex-wrap gap-3">
              {tutor.approvalStatus !== "rejected" && (
                <button
                  type="button"
                  disabled={decisionBusy || !reviewAvailable}
                  onClick={() => onDecision("rejected")}
                  className="rounded-xl border border-red-600 px-4 py-3 text-sm font-bold text-red-700 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Reject application
                </button>
              )}

              {tutor.approvalStatus !== "approved" && (
                <button
                  type="button"
                  disabled={decisionBusy || !reviewAvailable}
                  onClick={() => onDecision("approved")}
                  className="rounded-xl bg-[#26469b] px-4 py-3 text-sm font-bold text-white disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {tutor.educatorApplicant ? "Approve course authoring" : "Approve tutor"}
                </button>
              )}
            </div>
          </>
        )}

        {children}
      </div>
    </section>
  );
}
