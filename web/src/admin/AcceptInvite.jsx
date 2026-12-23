import React, { useEffect, useState } from "react";
import { supabase } from "./supabase.js";
import "./admin.css";
import PasswordField from "./PasswordField.jsx";

export default function AcceptInvite() {
  const [session, setSession] = useState(null);
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [complete, setComplete] = useState(false);

  useEffect(() => {
    let alive = true;
    supabase.auth.getSession().then(({ data, error }) => {
      if (!alive) return;
      if (error) setError(error.message);
      setSession(data.session ?? null);
      setLoading(false);
    });

    const { data: listener } = supabase.auth.onAuthStateChange((_event, next) => {
      if (alive) setSession(next);
    });

    return () => { alive = false; listener.subscription.unsubscribe(); };
  }, []);

  async function accept(event, updatePassword = true) {
    event?.preventDefault();
    setError("");

    if (updatePassword && password.length < 8) return setError("Use at least 8 characters for your password.");
    if (updatePassword && password !== confirmPassword) return setError("The passwords do not match.");

    setBusy(true);
    try {
      if (!session?.user) throw new Error("Invitation session missing or expired. Reopen the latest invitation email.");
      if (!session.user.email_confirmed_at) throw new Error("Email verification is incomplete. Reopen the invitation email.");

      if (updatePassword) {
        const { error: passwordError } = await supabase.auth.updateUser({ password });
        if (passwordError) throw passwordError;
      }

      const { data, error: activationError } = await supabase.functions.invoke(
        "complete-organization-registration"
      );

      if (activationError) throw activationError;
      if (data?.error) throw new Error(data.error);
      if (!data?.success) throw new Error("Organisation membership activation was not confirmed.");

      setComplete(true);
      window.setTimeout(() => window.location.replace("/admin"), 1200);
    } catch (e) {
      setError(e.message || "Invitation acceptance failed.");
    } finally {
      setBusy(false);
    }
  }

  if (loading) return <div className="ac-admin-loading">Verifying invitation...</div>;

  return <main className="ac-admin-login-wrap">
    <form className="ac-admin-login" onSubmit={accept}>
      <div className="ac-admin-brand">ACOUSTIQ <span>AI</span></div>
      <p className="ac-admin-eyebrow">SECURE ORGANISATION ACCESS</p>
      <h1>Accept your invitation</h1>
      {complete ? <p>Email verified and organisation access activated. Opening your workspace...</p>
        : session?.user ? <>
          <p>Invitation for <strong>{session.user.email}</strong></p>
          <label>Create password<PasswordField autoComplete="new-password" minLength={8} required value={password} onChange={e => setPassword(e.target.value)} /></label>
          <label>Confirm password<PasswordField autoComplete="new-password" minLength={8} required value={confirmPassword} onChange={e => setConfirmPassword(e.target.value)} /></label>
          {error && <p className="ac-admin-error">{error}</p>}
          <button disabled={busy}>{busy ? "Activating account..." : "Set password and continue"}</button>
          <button type="button" className="ac-admin-button-secondary" disabled={busy} onClick={() => accept(null, false)}>
            {busy ? "Activating account..." : "I have already set my password — activate access"}
          </button>
        </> : <>
          <p>The invitation did not establish a valid session. It may have expired or already been used.</p>
          {error && <p className="ac-admin-error">{error}</p>}
          <a href="/admin">Go to sign in</a>
        </>}
    </form>
  </main>;
}
