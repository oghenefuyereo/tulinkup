"use client";
import { useEffect, useState } from "react";
import Link from "next/link";

export default function AccountEmailForm({ mode }) {
  const [token, setToken] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (mode === "forgot-password") return;
    const value = new URLSearchParams(window.location.hash.slice(1)).get("token");
    if (value && /^[a-f0-9]{64}$/.test(value)) setToken(value);
    if (window.location.hash) {
      // Keep recovery secrets out of subsequent navigation and URLs.
      window.history.replaceState(null, "", window.location.pathname);
    }
  }, [mode]);
  const reset = mode === "reset-password";
  const verify = mode === "verify-email";
  const tokenForm = reset || (verify && token);
  async function submit(event) {
    event.preventDefault();
    if (busy || done) return;
    setError("");
    setMessage("");
    if (reset && (!token || password !== confirm)) {
      setError(token ? "Passwords do not match." : "Open the password reset link from your email.");
      return;
    }
    if (reset && new TextEncoder().encode(password).length > 72) {
      setError("Password must be no more than 72 UTF-8 bytes.");
      return;
    }
    const action = verify && !token ? "resend-verification" : mode;
    setBusy(true);
    try {
      const result = await fetch("/api/auth/" + action, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(tokenForm ? { token, ...(reset ? { password } : {}) } : { email }),
        cache: "no-store"
      });
      const data = await result.json();
      if (!result.ok) { setError(data.error || "Unable to complete request."); return; }
      setMessage(data.message);
      if (tokenForm) {
        setDone(true);
        setToken("");
        setPassword("");
        setConfirm("");
      }
    } catch { setError("Service temporarily unavailable."); }
    finally { setBusy(false); }
  }
  const heading = reset ? "Reset your password" : verify ? "Verify your email" : "Forgot your password?";
  const inputClass = "mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-gray-900";
  return (
    <main className="mx-auto my-12 max-w-md px-5">
      <section className="rounded-2xl border border-gray-200 bg-white p-6 shadow-sm">
        <h1 className="text-2xl font-semibold text-gray-900">{heading}</h1>
        <p className="mt-2 text-sm text-gray-600">
          {reset ? "Enter a new password using your recovery link." :
            verify && token ? "Confirm that you want to verify your email address." :
            "Enter your account email to request a secure link."}
        </p>
        {mode === "forgot-password" && <p className="mt-2 text-sm text-gray-600">
          If you registered using Google or GitHub, recover access through that provider.
        </p>}
        {!done && (
          <form onSubmit={submit} className="mt-5 space-y-4">
            {!tokenForm && <label className="block text-sm font-medium text-gray-700">Email address
              <input className={inputClass} type="email" autoComplete="email" required maxLength={254}
                value={email} onChange={e => setEmail(e.target.value)} />
            </label>}
            {reset && <>
              <label className="block text-sm font-medium text-gray-700">New password
                <input className={inputClass} type="password" autoComplete="new-password"
                  required minLength={8} maxLength={72} value={password} onChange={e => setPassword(e.target.value)} />
              </label>
              <label className="block text-sm font-medium text-gray-700">Confirm password
                <input className={inputClass} type="password" autoComplete="new-password"
                  required minLength={8} maxLength={72} value={confirm} onChange={e => setConfirm(e.target.value)} />
              </label>
            </>}
            <button type="submit" disabled={busy || (reset && !token)}
              className="w-full rounded-lg bg-blue-700 px-4 py-3 font-semibold text-white disabled:opacity-50">
              {busy ? "Please wait…" : reset ? "Reset password" : verify && token ? "Verify email" : "Send email"}
            </button>
          </form>
        )}
        {error && <p role="alert" className="mt-4 text-sm text-red-700">{error}</p>}
        {message && <p role="status" className="mt-4 text-sm text-green-700">{message}</p>}
        {reset && !token && !done && <Link className="mt-4 block text-sm text-blue-700 underline" href="/forgot-password">Request another reset link</Link>}
        <Link className="mt-5 block text-center text-sm text-blue-700 underline" href="/login">Back to login</Link>
      </section>
    </main>
  );
}
