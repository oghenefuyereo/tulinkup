"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { startAuthentication, startRegistration } from "@simplewebauthn/browser";
import { confirmAdministratorAction, mfaRequest } from "@/lib/adminMfaClient";

export default function AdminMfaPanel({ security = false }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [status, setStatus] = useState(null);
  const [recovery, setRecovery] = useState(false);
  const [codes, setCodes] = useState([]);

  useEffect(() => {
    if (!security) return;
    let mounted = true;
    mfaRequest("status").then(data => { if (mounted) setStatus(data); })
      .catch(() => { if (mounted) setMessage("Sign in again to manage account security."); });
    return () => { mounted = false; };
  }, [security]);

  async function verify() {
    setBusy(true);
    setMessage("");
    try {
      const challenge = await mfaRequest("options");
      if (challenge.approvalRequired) {
        setMessage(challenge.enrollmentReference
          ? `Give your Super Administrator this enrollment reference through an independently verified channel: ${challenge.enrollmentReference}. Stay on this page and retry after approval.`
          : "An operator must approve authenticator enrollment. Contact your authorized operator.");
        return;
      }
      const response = challenge.registering
        ? await startRegistration({ optionsJSON: challenge.options })
        : await startAuthentication({ optionsJSON: challenge.options });
      const result = await mfaRequest("finish", { response });
      if (result.anotherAuthenticator) setMessage("Use a second, independently held authenticator to finish enrollment.");
      else if (result.recoveryCodes) setCodes(result.recoveryCodes);
      else window.location.replace("/dashboard/admin");
    } catch (error) {
      setMessage(error.name === "NotAllowedError" ? "Authenticator verification was cancelled." :
        "Administrator verification could not be completed. Try again or sign in again if the request expired.");
    } finally { setBusy(false); }
  }

  async function recover(event) {
    event.preventDefault();
    const form = event.currentTarget;
    setBusy(true);
    try {
      await mfaRequest("recover", { code: new FormData(form).get("code") });
      form.reset();
      setRecovery(false);
      setMessage("Recovery proof accepted. Register a replacement authenticator to continue.");
    } catch {
      setMessage("Recovery could not be authorized. Check your code and operator approval.");
    } finally { setBusy(false); }
  }

  async function regenerate() {
    setBusy(true);
    setMessage("");
    try {
      const proof = await confirmAdministratorAction("regenerate_codes");
      const data = await mfaRequest("regenerate", {}, proof);
      setCodes(data.recoveryCodes);
      setStatus(await mfaRequest("status"));
    } catch {
      setMessage("Code regeneration could not be confirmed. Review account security before retrying.");
    } finally { setBusy(false); }
  }

  return (
    <section className="panel space-y-4 p-6">
      <h1 className="text-2xl font-extrabold text-[#173472]">{security ? "Account security" : "Administrator verification"}</h1>
      {status && <div className="space-y-2">
        <p>Enrolled authenticators: {status.authenticators}</p>
        <p>Remaining recovery codes: {status.remaining_codes}</p>
        <p>Session started {new Date(status.issued_at).toLocaleString()} and expires by {new Date(status.expires_at).toLocaleString()}.</p>
        {status.activity?.length > 0 && <>
          <h2 className="font-semibold">Recent security activity</h2>
          <ul>{status.activity.map((event, index) => <li key={event.created_at + "-" + index}>
            {event.action.replaceAll("_", " ")} · {new Date(event.created_at).toLocaleString()}
          </li>)}</ul>
        </>}
      </div>}
      {codes.length > 0 ? (
        <>
          <p>Save these one-time recovery codes now. They are shown only once. Recovery also requires operator approval.</p>
          <ul className="grid gap-1 font-mono sm:grid-cols-2">{codes.map(code => <li key={code}>{code}</li>)}</ul>
          {security
            ? <button type="button" className="btn-secondary" onClick={() => setCodes([])}>Done</button>
            : <button type="button" className="btn-primary" onClick={() => window.location.replace("/dashboard/admin")}>Continue to dashboard</button>}
        </>
      ) : security ? (
        <button type="button" className="btn-primary" disabled={busy || !status} onClick={regenerate}>Regenerate recovery codes</button>
      ) : (
        <div className="space-y-3">
          <p>Use a passkey or security key to continue. Operator approval is required for first enrollment or recovery. Super Admins need two distinct passkeys or security keys.</p>
          <button type="button" className="btn-primary" disabled={busy} onClick={verify}>Use authenticator</button>
          <button type="button" className="btn-secondary" disabled={busy} onClick={() => setRecovery(!recovery)}>Use a recovery code</button>
          {recovery && <form method="post" onSubmit={recover}>
            <label className="block">Recovery code
              <input name="code" type="password" autoComplete="off" maxLength={32} required className="mt-2 rounded border p-2" />
            </label>
            <button className="btn-secondary mt-2" disabled={busy}>Confirm recovery</button>
          </form>}
          <p><Link href="/login" className="underline">Back to sign in</Link></p>
        </div>
      )}
      {message && <p role="status">{message}</p>}
    </section>
  );
}
