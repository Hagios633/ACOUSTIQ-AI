import React, { useEffect, useState } from "react";
import { createClient } from "@supabase/supabase-js";
const supabase = createClient("https://susuqhoznhpgognynubp.supabase.co","sb_publishable_tpp5mmtElePCZxeUt0coiw_ut-U3sfE",{auth:{storageKey:"acoustiq-recovery-v3",storage:window.sessionStorage,persistSession:true,autoRefreshToken:true,detectSessionInUrl:false,flowType:"implicit"}});
import "./admin.css";
import PasswordField from "./PasswordField.jsx";
let recoveryExchange = null;

function readRecoveryCallbackError() {
  const params = new URLSearchParams(window.location.search);
  const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ""));
  for (const [key, value] of hashParams.entries()) params.set(key, value);

  const code = params.get("error_code") || "";
  const description = params.get("error_description") || params.get("error") || "";
  if (!code && !description) return "";

  const normalized = `${code} ${description}`.toLowerCase();
  if (normalized.includes("otp_expired") || normalized.includes("expired") || normalized.includes("invalid")) {
    return "This password reset link is invalid or has expired. Request a new reset link below.";
  }
  return description
    ? `The password reset link could not be verified: ${description.replaceAll("+", " ")}`
    : "The password reset link could not be verified. Request a new one below.";
}

function clearRecoveryCallbackUrl() {
  window.history.replaceState(null, "", "/reset-password");
}

export default function ResetPassword() {
  const [email, setEmail] = useState(() => new URLSearchParams(window.location.search).get("email") || "");
  const [password, setPassword] = useState("");
  const [recoveryEmail, setRecoveryEmail] = useState("");
  const [recoveryUserId, setRecoveryUserId] = useState(null);
  const [confirmPassword, setConfirmPassword] = useState("");
  const [sessionReady, setSessionReady] = useState(false);
  const [recoverySession, setRecoverySession] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(() => readRecoveryCallbackError());
  const [notice, setNotice] = useState("");
  const [complete, setComplete] = useState(false);

  useEffect(() => {
    let alive = true;
    async function checkSession() {
      const search = new URLSearchParams(window.location.search);
      const hash = new URLSearchParams(window.location.hash.replace(/^#/, ""));
      const callbackError = readRecoveryCallbackError();
      const callback = hash.get("type") === "recovery" || search.get("type") === "recovery" || search.has("code") || search.has("token_hash");
      if (callbackError) throw new Error(callbackError);
      let account;
      if (callback) {
        const key = window.location.href;
        if (!recoveryExchange || recoveryExchange.key !== key) {
          const promise = (async () => {
            sessionStorage.removeItem("acoustiq_verified_recovery_v3");
            let result;
            if (hash.get("type") === "recovery" && hash.get("access_token") && hash.get("refresh_token")) {
              result = await supabase.auth.setSession({access_token:hash.get("access_token"),refresh_token:hash.get("refresh_token")});
            } else if (search.get("type") === "recovery" && search.get("token_hash")) {
              result = await supabase.auth.verifyOtp({token_hash:search.get("token_hash"),type:"recovery"});
            } else if (search.has("code")) {
              result = await supabase.auth.exchangeCodeForSession(search.get("code"));
            } else throw new Error("Incomplete recovery link. Request a new one.");
            if (result.error) throw result.error;
            const {data,error} = await supabase.auth.getUser();
            if (error) throw error;
            if (!data.user?.id || !data.user?.email) throw new Error("Recovery account missing.");
            const account = {id:data.user.id,email:data.user.email.trim().toLowerCase()};
            sessionStorage.setItem("acoustiq_verified_recovery_v3",JSON.stringify(account));
            clearRecoveryCallbackUrl();
            return account;
          })();
          recoveryExchange = {key,promise};
        }
        account = await recoveryExchange.promise;
      } else {
        const saved = sessionStorage.getItem("acoustiq_verified_recovery_v3");
        if (saved) account = JSON.parse(saved);
        else if (search.get("flow") === "recovery") throw new Error("Invalid or incomplete link. Request a new one.");
      }
      if (account) {
        const {data,error} = await supabase.auth.getUser();
        if (error) throw error;
        if (data.user?.id !== account.id || data.user?.email?.trim().toLowerCase() !== account.email) {
          sessionStorage.removeItem("acoustiq_verified_recovery_v3");
          throw new Error("Recovery session expired. Request a new reset link.");
        }
        if (!alive) return;
        setRecoveryUserId(account.id);
        setRecoveryEmail(account.email);
        setRecoverySession(true);
        setError("");
      }
      if (alive) setSessionReady(true);
    }
    checkSession().catch(e => {
      if (!alive) return;
      setRecoverySession(false);
      setRecoveryUserId(null);
      setRecoveryEmail("");
      setError(e.message || "Unable to verify the password reset link.");
      setSessionReady(true);
    });
    return () => { alive = false; };
  }, []);

  async function sendReset(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");

    try {
      const target = email.trim();
      if (!target) throw new Error("Enter the email address associated with your account.");

      
      sessionStorage.removeItem("acoustiq_verified_recovery_v3");
      recoveryExchange = null;
      sessionStorage.removeItem("acoustiq_password_recovery_pending");
      const { error: signOutError } = await supabase.auth.signOut({ scope: "local" });
      if (signOutError) throw signOutError;
      const redirectTo = `${window.location.origin}/reset-password?flow=recovery`;
      const { error: resetError } = await supabase.auth.resetPasswordForEmail(target, {
        redirectTo,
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
      const expected = recoveryUserId;
      const { data: verified, error: verifyError } = await supabase.auth.getUser();
      if (verifyError) throw verifyError;
      if (!expected || verified.user?.id !== expected || verified.user?.email?.trim().toLowerCase() !== recoveryEmail) {
        throw new Error("Account mismatch. No password was changed. Request a new reset link for the correct email.");
      }
      const { error: updateError } = await supabase.auth.updateUser({ password });
      if (updateError) throw updateError;

      sessionStorage.removeItem("acoustiq_verified_recovery_v3");
      await supabase.auth.signOut({ scope: "local" });
      clearRecoveryCallbackUrl();
      setComplete(true);
      setNotice("Your password has been updated successfully. Sign in using your new password.");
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
      {recoverySession && recoveryUserId && recoveryEmail && !complete ? <>
        <h1>Set a new password</h1>
        <p>Account: <strong>{recoveryEmail}</strong></p>
        <form className="ac-admin-auth-form" onSubmit={savePassword}>
          <label>New password<PasswordField autoComplete="new-password" minLength={8} required value={password} onChange={e => setPassword(e.target.value)} /></label>
          <label>Confirm new password<PasswordField autoComplete="new-password" minLength={8} required value={confirmPassword} onChange={e => setConfirmPassword(e.target.value)} /></label>
          {error && <p className="ac-admin-error">{error}</p>}
          <button disabled={busy}>{busy ? "Updating password..." : "Update password"}</button>
        </form>
      </> : complete ? <>
        <h1>Password updated</h1>
        {notice && <p className="ac-admin-notice">{notice}</p>}
        <a className="ac-admin-auth-link" href="/login">Return to sign in</a>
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
      {!complete && <a className="ac-admin-auth-link" href="/login">Back to sign in</a>}
    </section>
  </main>;
}
