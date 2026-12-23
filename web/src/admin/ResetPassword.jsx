import React, { useEffect, useState } from "react";
import { supabase } from "./supabase.js";
import "./admin.css";

export default function ResetPassword() {
  const [email, setEmail] = useState(() => new URLSearchParams(window.location.search).get("email") || "");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [sessionReady, setSessionReady] = useState(false);
  const [recoverySession, setRecoverySession] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [complete, setComplete] = useState(false);

  useEffect(() => {
    let alive = true;

    // Register first so the recovery event cannot be missed while the URL is parsed.
    const { data: listener } = supabase.auth.onAuthStateChange((event, session) => {
      if (!alive) return;
      if (event === "PASSWORD_RECOVERY") setRecoverySession(Boolean(session));
    });

    async function checkSession() {
      const recoveryPending = sessionStorage.getItem("acoustiq_password_recovery_pending") === "1";

      // Supabase may still be exchanging the recovery callback in the URL for a
      // session when this page mounts. Do not clear the recovery marker on the
      // first empty getSession() result; wait for that exchange to finish.
      let session = null;
      let sessionError = null;
      for (let attempt = 0; attempt < 20; attempt += 1) {
        const result = await supabase.auth.getSession();
        session = result.data?.session || null;
        sessionError = result.error || null;
        if (session || !recoveryPending) break;
        await new Promise(resolve => window.setTimeout(resolve, 250));
        if (!alive) return;
      }

      if (!alive) return;
      if (sessionError) setError(sessionError.message);
      if (session && recoveryPending) {
        setRecoverySession(true);
      } else if (recoveryPending) {
        // The callback did not establish a session after the exchange window.
        // Clear only now, so a later ordinary sign-in cannot be mistaken for
        // a password-recovery session.
        sessionStorage.removeItem("acoustiq_password_recovery_pending");
      }
      setSessionReady(true);
    }

    checkSession();

    return () => { alive = false; listener.subscription.unsubscribe(); };
  }, []);

  async function sendReset(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const target = email.trim();
      if (!target) throw new Error("Enter the email address associated with your account.");
      const { error: resetError } = await supabase.auth.resetPasswordForEmail(target, {
        redirectTo: `${window.location.origin}/reset-password`,
      });
      if (resetError) throw resetError;
      setNotice("If an account exists for that email address, a password reset link has been sent. Check your inbox and spam folder.");
    } catch (e) {
      setError(e.message || "Unable to send the reset link.");
    } finally {
      setBusy(false);
    }
  }

  async function savePassword(event) {
    event.preventDefault();
    setError("");
    setNotice("");
    if (password.length < 8) return setError("Use at least 8 characters for your new password.");
    if (password !== confirmPassword) return setError("The passwords do not match.");

    setBusy(true);
    try {
      const { error: updateError } = await supabase.auth.updateUser({ password });
      if (updateError) throw updateError;
      sessionStorage.removeItem("acoustiq_password_recovery_pending");
      setComplete(true);
      setNotice("Your password has been updated successfully.");
    } catch (e) {
      setError(e.message || "Unable to update the password. Request a new reset link.");
    } finally {
      setBusy(false);
    }
  }

  if (!sessionReady) return <div className="ac-admin-loading">Verifying password reset link...</div>;

  return <main className="ac-admin-login-wrap">
    <section className="ac-admin-login">
      <div className="ac-admin-brand">ACOUSTIQ <span>AI</span></div>
      <p className="ac-admin-eyebrow">SECURE ACCOUNT RECOVERY</p>
      {recoverySession && !complete ? <>
        <h1>Set a new password</h1>
        <form className="ac-admin-auth-form" onSubmit={savePassword}>
          <label>New password<input type="password" autoComplete="new-password" minLength={8} required value={password} onChange={e => setPassword(e.target.value)} /></label>
          <label>Confirm new password<input type="password" autoComplete="new-password" minLength={8} required value={confirmPassword} onChange={e => setConfirmPassword(e.target.value)} /></label>
          {error && <p className="ac-admin-error">{error}</p>}
          <button disabled={busy}>{busy ? "Updating password..." : "Update password"}</button>
        </form>
      </> : complete ? <>
        <h1>Password updated</h1>
        {notice && <p className="ac-admin-notice">{notice}</p>}
        <a className="ac-admin-auth-link" href="/admin">Continue to sign in</a>
      </> : <>
        <h1>Reset your password</h1>
        <p>Enter your account email address and we will send you a secure reset link.</p>
        <form className="ac-admin-auth-form" onSubmit={sendReset}>
          <label>Email address<input type="email" autoComplete="email" required value={email} onChange={e => setEmail(e.target.value)} /></label>
          {error && <p className="ac-admin-error">{error}</p>}
          {notice && <p className="ac-admin-notice">{notice}</p>}
          <button disabled={busy}>{busy ? "Sending link..." : "Send password reset link"}</button>
        </form>
      </>}
      {!complete && <a className="ac-admin-auth-link" href="/admin">Back to sign in</a>}
    </section>
  </main>;
}
