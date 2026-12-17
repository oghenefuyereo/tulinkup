"use client";

import { useEffect, useState } from "react";
import PartnerSpaces from "./PartnerSpaces";
import {partnershipRequest} from "@/lib/partnershipRequest";
import { hasCurrentCampus } from "@/lib/studentCampusNav.mjs";
import Link from "next/link";
import { useAuth } from "@/context/AuthContext";
import CampusInstitutionRequest from "./CampusInstitutionRequest";

const API = "/api/profile/campus";

const fieldClass =
  "w-full rounded-xl border border-[#dce2ec] bg-white px-4 py-3 text-sm text-[#17243b] outline-none focus:border-[#26469b] focus:ring-2 focus:ring-[#26469b]/15 disabled:bg-slate-100";

const primaryClass =
  "rounded-xl bg-[#26469b] px-5 py-3 text-sm font-bold text-white hover:bg-[#173472] disabled:cursor-not-allowed disabled:opacity-50";

async function campusRequest(path, options = {}) {
  const response = await fetch(`${API}/${path}`, {
    credentials: "same-origin",
    cache: "no-store",
    ...options,
    headers: {
      ...(options.body
        ? { "Content-Type": "application/json" }
        : {}),
      ...options.headers,
    },
  });

  const result = await response.json().catch(() => null);

  if (!response.ok || result?.success !== true) {
    throw new Error(
      result?.message || "Unable to complete your Campus request."
    );
  }

  return result;
}

function MembershipForm({ onMembershipsChange }) {
  const [memberships, setMemberships] = useState(null);
  const [institutions, setInstitutions] = useState([]);
  const [search, setSearch] = useState("");
  const [institution, setInstitution] = useState(null);
  const [programId, setProgramId] = useState("");
  const [affiliationType, setAffiliationType] = useState("student");
  const [schoolEmail, setSchoolEmail] = useState("");
  const [challenge, setChallenge] = useState(null);
  const [code, setCode] = useState("");
  const [clock, setClock] = useState(0);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const [manual,setManual]=useState(false);
  const [suggestion,setSuggestion]=useState(null);
  const parts=schoolEmail.trim().toLowerCase().split("@");
  const domain=parts.length===2&&parts[0]?parts[1]:"";
  useEffect(()=>{
    if(manual||challenge||busy||suggestion?.domain===domain||!/^[-a-z0-9.]+[.][a-z]{2,63}$/.test(domain))return;
    let active=true;
    const timer=setTimeout(async()=>{
      try{
        const {match}=await partnershipRequest("campus",{op:"resolve",domain});
        if(!active)return;
        if(!match){setSuggestion({domain,match:null});return;}
        if(String(institution?.id)!==match.id){
          const details=await campusRequest("institutions/"+match.id);
          if(!active)return;
          setInstitutions(prev=>prev.some(i=>String(i.id)===match.id)?prev:[match,...prev]);
          setProgramId("");
          setInstitution(details.institution);
        }
        setSuggestion({domain,match});
      }catch{if(active)setSuggestion({domain,match:null});}
    },450);
    return ()=>{active=false;clearTimeout(timer);};
  },[manual,challenge,busy,domain,institution?.id,suggestion?.domain]);
  const [notice, setNotice] = useState("");

  useEffect(() => {
    const controller = new AbortController();

    async function load() {
      try {
        const [directory, existing] = await Promise.all([
          campusRequest("institutions", {
            signal: controller.signal,
          }),
          campusRequest("memberships", {
            signal: controller.signal,
          }),
        ]);

        if (controller.signal.aborted) return;

        setInstitutions(directory.institutions);
        setMemberships(existing.memberships);
      } catch (err) {
        if (!controller.signal.aborted) {
          setError(err.message);
        }
      } finally {
        if (!controller.signal.aborted) {
          setBusy(false);
        }
      }
    }

    void load();

    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (!challenge) return;

    const timer = window.setInterval(() => {
      setClock(Date.now());
    }, 1000);

    return () => window.clearInterval(timer);
  }, [challenge]);

  useEffect(() => {
    onMembershipsChange?.(memberships);
  }, [memberships, onMembershipsChange]);

  const resendSeconds = challenge
    ? Math.max(0, Math.ceil((challenge.resendAt - clock) / 1000))
    : 0;

  const expiresSeconds = challenge
    ? Math.max(0, Math.ceil((challenge.expiresAt - clock) / 1000))
    : 0;

  async function leaveMembership(membership) {
    if (busy || challenge) return;

    const confirmed = window.confirm(
      `Leave ${membership.institutionName}? You can verify your school email again if you want to rejoin.`
    );

    if (!confirmed) return;

    setBusy(true);
    setError("");
    setNotice("");

    try {
      await campusRequest(
        `memberships/${membership.institutionId}/leave`,
        {
          method: "POST",
          body: JSON.stringify({}),
        }
      );

      setMemberships(previous =>
        previous.filter(
          item => item.institutionId !== membership.institutionId
        )
      );

      setNotice("You have left this campus.");
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function searchInstitutions(event) {
    event.preventDefault();
    setManual(true);

    setBusy(true);
    setError("");
    setNotice("");

    try {
      const result = await campusRequest(
        `institutions?search=${encodeURIComponent(search.trim())}`
      );

      setInstitutions(result.institutions);
      setInstitution(null);
      setProgramId("");
      setManual(true);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function selectInstitution(id) {
    setInstitution(null);
    setProgramId("");
    setManual(true);
    setError("");
    setNotice("");

    if (!id) return;

    setBusy(true);

    try {
      const result = await campusRequest(
        `institutions/${encodeURIComponent(id)}`
      );

      setInstitution(result.institution);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function sendCode(event) {
    event?.preventDefault();

    if (!institution || busy) return;

    if (challenge && resendSeconds > 0) return;

    setError("");
    setNotice("");

    const email = schoolEmail.trim().toLowerCase();
    const parts = email.split("@");

    if (
      parts.length !== 2 ||
      !parts[0] ||
      parts[0].includes("+") ||
      !institution.emailDomains.includes(parts[1])
    ) {
      setError(
        "Enter an official school email from the selected institution. Personal email addresses are not accepted."
      );
      return;
    }

    setBusy(true);

    try {
      const result = await campusRequest(
        "verification/request",
        {
          method: "POST",
          body: JSON.stringify({
            institutionId: institution.id,
            programId: programId || null,
            affiliationType,
            schoolEmail: email,
          }),
        }
      );

      const now = Date.now();

      setClock(now);
      setChallenge({
        id: result.challengeId,
        expiresAt: new Date(result.expiresAt).getTime(),
        resendAt: now + result.resendAfterSeconds * 1000,
      });

      setCode("");
      setNotice("Verification code sent to your school email.");
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function confirmCode(event) {
    event.preventDefault();

    if (
      busy ||
      !challenge ||
      expiresSeconds === 0 ||
      !/^\d{6}$/.test(code)
    ) {
      return;
    }

    setBusy(true);
    setError("");
    setNotice("");

    try {
      await campusRequest("verification/confirm", {
        method: "POST",
        body: JSON.stringify({
          challengeId: challenge.id,
          code,
        }),
      });

      setChallenge(null);
      setCode("");
      setSuggestion(null);
      setSchoolEmail("");
      setInstitution(null);
      setProgramId("");

      setNotice("Your school email has been verified successfully.");

      try {
        const result = await campusRequest("memberships");
        setMemberships(result.memberships);
      } catch {
        setError(
          "Membership verified. Refresh this page to view your updated memberships."
        );
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      {!!memberships?.length&&<PartnerSpaces compact key={memberships.map(m=>m.institutionId).join(",")}/>}
      {memberships && memberships.length > 0 && (
        <div className="space-y-3">
          <h3 className="font-bold text-[#173472]">
            Your campuses
          </h3>

          {memberships.map((membership) => (
            <article
              key={membership.institutionId}
              className="rounded-xl border border-[#e3e7ef] p-4"
            >
              <p className="font-bold text-[#173472]">
                {membership.institutionName}
              </p>

              <p className="mt-1 text-sm text-slate-600">
                {membership.programName || "Program not specified"}
                {" · "}
                {membership.affiliationType === "alumni"
                  ? "Alumni"
                  : "Student"}
              </p>

              <p className="mt-3 text-xs font-semibold text-emerald-700">
                Verified institutional email
              </p>

              {!membership.institutionEnabled && (
                <p className="mt-2 text-xs text-slate-500">
                  This institution is currently unavailable.
                </p>
              )}

              <button
                type="button"
                disabled={busy || Boolean(challenge)}
                onClick={() => void leaveMembership(membership)}
                className="mt-3 text-sm font-semibold text-red-700 disabled:opacity-50"
              >
                Leave campus
              </button>
            </article>
          ))}
          {hasCurrentCampus(memberships) && (
            <Link href="/dashboard/student/sponsored" className="inline-flex rounded-xl bg-[#26469b] px-4 py-3 text-sm font-bold text-white">
              View sponsored tutoring opportunities
            </Link>
          )}
        </div>
      )}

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

      {!challenge ? (
        <>
              <div className="space-y-2">
                <label
                  htmlFor="campus-email"
                  className="block text-sm font-semibold"
                >
                  Official school email
                </label>

                <input
                  id="campus-email" form="campus-verification"
                  type="email"
                  autoComplete="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  required
                  maxLength={254}
                  disabled={busy}
                  className={fieldClass}
                  placeholder="Enter your school email"
                  value={schoolEmail}
                  onChange={(event) =>
                    {
                      const next=event.target.value;
                      if(next.trim().toLowerCase().split("@")[1]!==domain)setSuggestion(null);
                      setManual(false);
                      setSchoolEmail(next);
                    }
                  }
                />

                <p className="text-xs leading-5 text-slate-500">
                  Accepted domains:{" "}
                  {institution?.emailDomains.join(", ") ||
                    "Enter your email or search below"}
                </p>

                <p className="text-xs leading-5 text-slate-500">
                  Your school email will not be displayed to other
                  members or replace your TuLinkUp login email.
                </p>
              </div>

          {!manual&&suggestion?.domain===domain&&<p role="status" className="text-sm font-semibold text-[#173472]">
            {suggestion.match?suggestion.match.name+(suggestion.match.partner?" · Official TuLinkUp partner":""):"No automatic match. Search for your institution or request a listing."}
          </p>}
          <form
            onSubmit={searchInstitutions}
            className="space-y-2"
          >
            <label
              htmlFor="campus-search"
              className="block text-sm font-semibold"
            >
              Find your institution
            </label>

            <div className="flex flex-wrap gap-2">
              <input
                id="campus-search"
                className={`${fieldClass} min-w-0 flex-1`}
                placeholder="College or university name"
                value={search}
                maxLength={100}
                disabled={busy}
                onChange={(event) => setSearch(event.target.value)}
              />

              <button
                className={primaryClass}
                disabled={busy}
                type="submit"
              >
                Search
              </button>
            </div>
          </form>

          <div className="space-y-2">
            <label
              htmlFor="campus-institution"
              className="block text-sm font-semibold"
            >
              Institution
            </label>

            <select
              id="campus-institution"
              className={fieldClass}
              disabled={busy}
              value={institution?.id || ""}
              onChange={(event) =>
                void selectInstitution(event.target.value)
              }
            >
              <option value="">Select your institution</option>

              {institutions.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name} ({item.countryCode})
                </option>
              ))}
            </select>

            {!busy && institutions.length === 0 && (
              <p className="text-sm text-slate-500">
                No matching institutions are available yet.
              </p>
            )}
          </div>

          <CampusInstitutionRequest
            request={campusRequest}
            disabled={busy}
          />

          {institution && (
            <form id="campus-verification" onSubmit={sendCode} className="space-y-4">
              <div className="space-y-2">
                <label
                  htmlFor="campus-program"
                  className="block text-sm font-semibold"
                >
                  Academic program
                </label>

                <select
                  id="campus-program"
                  className={fieldClass}
                  value={programId}
                  disabled={busy}
                  onChange={(event) => setProgramId(event.target.value)}
                >
                  <option value="">
                    Program not listed / choose later
                  </option>

                  {institution.programs.map((program) => (
                    <option key={program.id} value={program.id}>
                      {program.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-2">
                <label
                  htmlFor="campus-affiliation"
                  className="block text-sm font-semibold"
                >
                  I am a
                </label>

                <select
                  id="campus-affiliation"
                  className={fieldClass}
                  value={affiliationType}
                  disabled={busy}
                  onChange={(event) =>
                    setAffiliationType(event.target.value)
                  }
                >
                  <option value="student">Current student</option>
                  <option value="alumni">Alumnus / Alumna</option>
                </select>
              </div>

              <button
                type="submit"
                className={primaryClass}
                disabled={busy || !institution.emailDomains.includes(domain)}
              >
                {busy ? "Please wait..." : "Send verification code"}
              </button>
            </form>
          )}
        </>
      ) : (
        <form onSubmit={confirmCode} className="space-y-4">
          <div>
            <h3 className="font-bold text-[#173472]">
              Verify your school email
            </h3>

            <p className="mt-2 text-sm text-slate-600">
              Enter the six-digit code sent to your school email.
            </p>
          </div>

          <label
            htmlFor="campus-code"
            className="block text-sm font-semibold"
          >
            Verification code
          </label>

          <input
            id="campus-code"
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            pattern="[0-9]{6}"
            required
            disabled={busy}
            className={`${fieldClass} text-center text-2xl tracking-[0.35em]`}
            placeholder="000000"
            value={code}
            onChange={(event) =>
              setCode(event.target.value.replace(/\D/g, "").slice(0, 6))
            }
          />

          <p className="text-sm text-slate-500">
            {expiresSeconds > 0
              ? `Code expires in ${Math.floor(expiresSeconds / 60)}:${String(expiresSeconds % 60).padStart(2, "0")}`
              : "This code has expired. Request a new code."}
          </p>

          <button
            type="submit"
            className={primaryClass}
            disabled={busy || code.length !== 6 || expiresSeconds === 0}
          >
            {busy ? "Please wait..." : "Verify and join campus"}
          </button>

          <div className="flex flex-wrap gap-4">
            <button
              type="button"
              disabled={busy || resendSeconds > 0}
              className="text-sm font-semibold text-[#26469b] disabled:opacity-50"
              onClick={() => void sendCode()}
            >
              {resendSeconds > 0
                ? `Resend in ${resendSeconds}s`
                : "Resend code"}
            </button>

            <button
              type="button"
              disabled={busy}
              className="text-sm font-semibold text-slate-600"
              onClick={() => {
                setChallenge(null);
                setCode("");
                setNotice("");
                setError("");
              }}
            >
              Change details
            </button>
          </div>
        </form>
      )}

      <p className="text-xs leading-5 text-slate-500">
        Email verification confirms access to an institutional
        mailbox. Enrollment, alumni status and peer tutor approval
        are separate from email verification.
      </p>
    </div>
  );
}

export default function CampusMembership({ onMembershipsChange }) {
  const { user, loading } = useAuth();

  return (
    <section
      id="campus-membership"
      tabIndex={-1}
      className="panel scroll-mt-28 space-y-4 p-5"
    >
      <div>
        <h2 className="text-xl font-extrabold text-[#173472]">
          Join your campus
        </h2>

        <p className="mt-2 text-sm leading-6 text-slate-600">
          Verify your school email to establish your academic
          affiliation on TuLinkUp.
        </p>
      </div>

      {loading ? (
        <p className="text-sm text-slate-500">
          Checking your account...
        </p>
      ) : !user ? (
        <div className="space-y-3">
          <p className="text-sm text-slate-600">
            Sign in to your student account to join your campus.
          </p>

          <Link
            href="/login"
            className="inline-flex rounded-xl bg-[#26469b] px-5 py-3 text-sm font-bold text-white"
          >
            Sign in
          </Link>
        </div>
      ) : user.role !== "student" ? (
        <p className="text-sm text-slate-600">
          Campus membership is available to student accounts.
        </p>
      ) : (
        <MembershipForm
          key={user.id || user.userId}
          onMembershipsChange={onMembershipsChange}
        />
      )}
    </section>
  );
}
