"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";

const subscribe = () => () => {};

export default function AcceptAdministratorInvitation() {
  const hydrated = useSyncExternalStore(subscribe, () => true, () => false);
  const invitation = useRef("");
  useEffect(() => {
    const fragment = new URLSearchParams(window.location.hash.slice(1));
    if (fragment.has("token")) {
      invitation.current = fragment.get("token") ?? "";
      window.history.replaceState(window.history.state, "", window.location.pathname);
    }
  }, []);

  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [accepted, setAccepted] = useState(false);

  async function accept(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const token = invitation.current;
    if (!/^[a-f0-9]{64}$/.test(token ?? "")) {
      setMessage("Open the invitation link from your email.");
      return;
    }
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch("/api/auth/administrator-invitations/accept", {
        method: "POST", cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, password: form.get("password") }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "The invitation could not be accepted.");
      invitation.current = "";
      setAccepted(true);
    } catch (error) {
      setMessage(error.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="page-wrap max-w-xl py-12">
      <div className="panel space-y-4 p-6">
        <h1 className="text-2xl font-extrabold text-[#173472]">Accept administrator invitation</h1>
        {accepted ? <p>Invitation accepted. <Link className="underline" href="/login">Sign in</Link> with your invited email address. Your Super Administrator must confirm your identity before you can enroll an authenticator.</p> :
          <form className="space-y-4" method="post" onSubmit={accept}>
            <label className="block">New password <input className="block w-full rounded border p-2" name="password" type="password" autoComplete="new-password" minLength={8} disabled={!hydrated} required /></label>
            <p role="status" aria-live="polite">{message}</p>
            <button className="rounded bg-[#173472] px-4 py-2 text-white" disabled={!hydrated || busy}>Accept invitation</button>
          </form>}
      </div>
    </main>
  );
}
