"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useAuth } from "@/context/AuthContext";

function maskEmail(email) {
  const [local, domain] = email.split("@");
  return local && domain ? `${local[0]}•••@${domain}` : "";
}

function digits(value) {
  return value.replace(/[^0-9]/g, "").slice(0, 6);
}

export default function AccountEmailForm({ mode, initialEmail = "", initialMessage = "" }) {
  const { user, clearUser } = useAuth();
  const reset = mode === "reset-password";
  const [token, setToken] = useState("");
  const [recovery, setRecovery] = useState(null);
  const [recoveryAttempt, setRecoveryAttempt] = useState(0);
  const [email, setEmail] = useState(initialEmail);
  const [validEmail, setValidEmail] = useState(Boolean(initialEmail));
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [recoveryProof, setRecoveryProof] = useState("");
  const [choosePassword, setChoosePassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(initialMessage);
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);
  const [requested, setRequested] = useState(Boolean(initialEmail));
  const [remaining, setRemaining] = useState(initialEmail ? 60 : 0);

  useEffect(() => {
    if (mode === "forgot-password") return;
    function readLink() {
      const { hash, pathname, search } = window.location;
      if (!hash) {
        if (reset) setToken(null);
        return;
      }
      const value = new URLSearchParams(hash.slice(1)).get("token");
      if (value && /^[a-f0-9]{64}$/.test(value)) {
        setToken(value);
        setCode("");
        setChoosePassword(false);
        setPassword("");
        setConfirm("");
        setError("");
        if (reset) {
          setRecoveryProof("");
          setDone(false);
          setMessage("");
        }
      } else if (reset) {
        setToken(null);
      }
      window.history.replaceState(window.history.state, "", pathname + search);
    }

    const task = window.setTimeout(readLink, 0);
    window.addEventListener("hashchange", readLink);
    return () => {
      window.clearTimeout(task);
      window.removeEventListener("hashchange", readLink);
    };
  }, [mode, reset]);

  useEffect(() => {
    if (!reset || !token) return;
    const controller = new AbortController();

    async function checkRecoveryLink() {
      try {
        const response = await fetch("/api/auth/reset-password/requirements", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ token }),
          cache: "no-store",
          signal: controller.signal,
        });
        const data = await response.json();
        if (controller.signal.aborted) return;
        if (response.ok && data.success === true && typeof data.requiresRecoveryProof === "boolean") {
          setRecovery({ token, requiresRecoveryProof: data.requiresRecoveryProof });
        } else {
          setRecovery({ token, invalid: response.status === 400 });
        }
      } catch {
        if (!controller.signal.aborted) setRecovery({ token });
      }
    }

    void checkRecoveryLink();
    return () => controller.abort();
  }, [reset, token, recoveryAttempt]);

  const coolingDown = remaining > 0;
  useEffect(() => {
    if (!coolingDown) return;
    const timer = window.setInterval(() => setRemaining(count => Math.max(0, count - 1)), 1000);
    return () => window.clearInterval(timer);
  }, [coolingDown]);

  const recoveryResult = token && recovery?.token === token ? recovery : null;
  const recoveryReady = typeof recoveryResult?.requiresRecoveryProof === "boolean";
  const requiresRecoveryProof = recoveryResult?.requiresRecoveryProof === true;
  const verify = mode === "verify-email";
  const useAccountEmail = verify && !initialEmail && Boolean(user?.maskedEmail);
  const masked = useAccountEmail ? user.maskedEmail : maskEmail(initialEmail);
  const showPassword = reset || (verify && choosePassword);
  const passwordMismatch = Boolean(confirm) && password !== confirm;
  const passwordTooLong = showPassword && new TextEncoder().encode(password).length > 72;
  const verificationReady =
    (Boolean(token) || ((useAccountEmail || validEmail) && /^[0-9]{6}$/.test(code))) &&
    (!showPassword || (password.length >= 8 && password === confirm && !passwordTooLong));
  const heading = reset ? "Reset your password" : verify ? "Verify your email" : "Forgot your password?";

  async function send(action, payload) {
    if (busy || done) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const result = await fetch("/api/auth/" + action, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        cache: "no-store",
      });
      const data = await result.json();
      if (!result.ok) {
        if (data.code === "PASSWORD_REQUIRED") setChoosePassword(true);
        setError(data.error || "Unable to complete request.");
        return;
      }
      setMessage(data.message);
      if (action === "resend-verification") {
        setRequested(true);
        setRemaining(60);
      }
      if (action === "verify-email" || action === "reset-password") {
        setDone(true);
        setToken("");
        setCode("");
        setPassword("");
        setConfirm("");
        setRecoveryProof("");
        clearUser();
      }
    } catch {
      setError("Service temporarily unavailable.");
    } finally {
      setBusy(false);
    }
  }

  function updateCode(input) {
    const value = digits(input.value);
    if (value !== input.value) {
      const caret = digits(input.value.slice(0, input.selectionStart)).length;
      input.value = value;
      input.setSelectionRange(caret, caret);
    }
    setCode(value);
    if (choosePassword) {
      setChoosePassword(false);
      setPassword("");
      setConfirm("");
    }
    setError("");
  }

  async function submit(event) {
    event.preventDefault();
    if ((reset && !recoveryReady) || (verify && !verificationReady)) return;
    if (showPassword && (password !== confirm || passwordTooLong)) {
      setError(password !== confirm ? "Passwords do not match." : "Use at most 72 UTF-8 bytes.");
      return;
    }
    if (reset) {
      return send(mode, { token, password, ...(requiresRecoveryProof ? { recoveryProof } : {}) });
    }
    const address = useAccountEmail ? undefined : email;
    if (!verify) return send(mode, { email: address });
    return send(mode, {
      ...(token ? { token } : { email: address, code }),
      ...(choosePassword ? { password } : {}),
    });
  }

  async function logout() {
    setError("");
    try {
      const response = await fetch("/api/auth/logout", { method: "POST", cache: "no-store" });
      if (!response.ok) throw new Error();
      clearUser();
      window.location.reload();
    } catch {
      setError("Unable to log out. Please try again.");
    }
  }

  return (
    <main className="mx-auto w-full max-w-lg px-4 py-8 sm:px-6 sm:py-14">
      <section className="panel space-y-5 p-5 sm:p-8">
        <h1 className="text-2xl font-extrabold sm:text-3xl">{heading}</h1>
        {reset && !done && !recoveryReady && (
          token === null || recoveryResult?.invalid ? (
            <p role="alert" className="text-sm text-red-700">
              This reset link is invalid, expired, or already used. Request a new reset link below.
            </p>
          ) : recoveryResult ? (
            <>
              <p role="alert" className="text-sm text-red-700">
                Unable to check the reset link. Please try again shortly.
              </p>
              <button type="button" className="btn-secondary" onClick={() => {
                setRecovery(null);
                setRecoveryAttempt(attempt => attempt + 1);
              }}>
                Try again
              </button>
            </>
          ) : (
            <p role="status" className="text-sm text-[#68758c]">Checking reset link…</p>
          )
        )}
        {!done && (!reset || recoveryReady) && (
          <>
            <p className="text-sm leading-6 text-[#68758c]">
              {verify
                ? token
                  ? "Confirm below to use the verification link from your email."
                  : "Enter the six-digit code from your email, or open the verification link in the same message."
                : reset
                  ? "Choose a new password for your TuLinkUp account."
                  : "Enter your account email to request a password reset link. If you sign in with Google or GitHub, recover access through that provider."}
            </p>
            {mode === "forgot-password" && (
              <p className="text-sm leading-6 text-[#68758c]">
                If you’re an administrator, contact your authorized TuLinkUp operator for separate recovery proof before requesting a reset link.
              </p>
            )}
            {useAccountEmail && !token && !requested && (
              <p className="text-sm leading-6 text-[#68758c]">
                If you need a code or link, select Send verification email.
              </p>
            )}
            {verify && masked && (
              <p className="break-all text-sm font-bold text-[#173472]">{masked}</p>
            )}
            <form onSubmit={submit} className="space-y-4">
              {!token && !reset && !masked && (
                <label className="block">
                  <span className="form-label">Email address</span>
                  <input className="form-input" type="email" autoComplete="email" required maxLength={254}
                    value={email} onChange={event => {
                      setEmail(event.target.value);
                      setValidEmail(event.target.validity.valid);
                      if (choosePassword) {
                        setChoosePassword(false);
                        setPassword("");
                        setConfirm("");
                        setError("");
                      }
                    }} />
                </label>
              )}
              {verify && !token && (
                <label className="block">
                  <span className="form-label">Verification code</span>
                  <input className="form-input max-w-xs tracking-widest" type="text" inputMode="numeric"
                    name="code" autoComplete="one-time-code" pattern="[0-9]{6}" required
                    onInput={event => updateCode(event.currentTarget)}
                    onPaste={event => {
                      const value = digits(event.clipboardData.getData("text"));
                      if (value.length === 6) {
                        event.preventDefault();
                        event.currentTarget.value = value;
                        updateCode(event.currentTarget);
                      }
                    }} />
                </label>
              )}
              {showPassword && <>
                <label className="block">
                  <span className="form-label">New password</span>
                  <input className="form-input" type="password" autoComplete="new-password" required minLength={8}
                    maxLength={72} value={password} onChange={event => setPassword(event.target.value)} />
                </label>
                <label className="block">
                  <span className="form-label">Confirm password</span>
                  <input className="form-input" type="password" autoComplete="new-password" required minLength={8}
                    maxLength={72} value={confirm} onChange={event => setConfirm(event.target.value)} />
                </label>
              </>}
              {reset && requiresRecoveryProof && (
                <div>
                  <label className="block">
                    <span className="form-label">Administrator recovery proof</span>
                    <input className="form-input" type="password" autoComplete="off" required pattern="[a-f0-9]{64}" maxLength={64}
                      aria-describedby="administrator-recovery-help"
                      value={recoveryProof} onChange={event => setRecoveryProof(event.target.value)} />
                  </label>
                  <p id="administrator-recovery-help" className="mt-1 text-sm text-[#68758c]">
                    Enter the proof your authorized TuLinkUp operator gave you separately from the reset email.
                  </p>
                </div>
              )}
              {verify && showPassword && (passwordMismatch || passwordTooLong) && (
                <p role="status" className="text-sm text-red-700">
                  {passwordTooLong ? "Use at most 72 UTF-8 bytes." : "Passwords do not match."}
                </p>
              )}
              <button type="submit" disabled={busy || (verify && !verificationReady)}
                className="btn-primary w-full disabled:opacity-50 sm:w-auto">
                {busy ? "Please wait…" : verify ? "Verify email" : reset ? "Reset password" : "Send reset link"}
              </button>
            </form>
            {verify && (
              <div className="flex flex-wrap items-center gap-3">
                <button type="button" className="btn-secondary" disabled={busy || coolingDown || (!useAccountEmail && !email)}
                  onClick={() => void send("resend-verification", { email: useAccountEmail ? undefined : email })}>
                  {coolingDown
                    ? `Resend in ${remaining}s`
                    : useAccountEmail && !requested
                      ? "Send verification email"
                      : "Resend verification email"}
                </button>
                {token && (
                  <button type="button" disabled={busy} className="text-sm font-bold text-[#26469b]" onClick={() => {
                    setToken("");
                    setChoosePassword(false);
                    setPassword("");
                    setConfirm("");
                    setError("");
                  }}>
                    Use a verification code
                  </button>
                )}
              </div>
            )}
          </>
        )}
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
        {message && <p role="status" className="text-sm text-green-800">{message}</p>}
        <div className="flex flex-wrap gap-4 text-sm font-semibold text-[#26469b]">
          <Link href="/login">{verify && done ? "Sign in" : "Back to login"}</Link>
          {mode !== "forgot-password" && (
            <Link href="/forgot-password">{reset ? "Request a new reset link" : "Account recovery"}</Link>
          )}
          {user && <button type="button" onClick={logout}>Log out</button>}
        </div>
      </section>
    </main>
  );
}
