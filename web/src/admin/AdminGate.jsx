import React, { createContext, useContext, useEffect, useRef, useState } from "react";
import { supabase } from "./supabase.js";
import AdminPortal from "./AdminPortal.jsx";
import App from "../App.jsx";
import "./admin.css";
import PasswordField from "./PasswordField.jsx";

const AuthContext = createContext(null);
export function useAcoustiqAuth() { return useContext(AuthContext); }

async function resolveUserRole(currentUser) {
  if (!currentUser) return null;

  const { data: owner, error: ownerError } = await supabase
    .from("platform_owners").select("user_id")
    .eq("user_id", currentUser.id).maybeSingle();

  if (ownerError) throw ownerError;
  if (owner) return "platform_owner";

  const { data: memberships, error } = await supabase
    .from("organization_memberships").select("role,status")
    .eq("user_id", currentUser.id);

  if (error) throw error;

  return memberships?.some(m => m.status === "active") ? "customer"
    : memberships?.some(m => m.status === "invited") ? "invited"
    : memberships?.some(m => m.status === "suspended") ? "suspended"
    : "unassigned";
}

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [role, setRole] = useState(null);
  const [loading, setLoading] = useState(true);
  const [authError, setAuthError] = useState("");
  const authRevision = useRef(0);
  const activeUserId = useRef(null);

  useEffect(() => {
    let alive = true;

    const { data: listener } = supabase.auth.onAuthStateChange((event, session) => {
      const current = session?.user ?? null;
      const nextUserId = current?.id ?? null;

      // Supabase Auth persists one session per browser profile and broadcasts
      // session changes between tabs. Never leave a previous account's role or
      // dashboard visible while a different account is being resolved.
      if (event === "TOKEN_REFRESHED" && nextUserId === activeUserId.current) return;

      activeUserId.current = nextUserId;
      const revision = ++authRevision.current;
      setLoading(true);
      setAuthError("");
      setUser(current);
      setRole(null);

      if (!current) {
        setLoading(false);
        return;
      }

      // Keep the auth callback synchronous; perform database role lookups
      // after Supabase has completed its internal auth-state notification.
      queueMicrotask(async () => {
        try {
          const nextRole = await resolveUserRole(current);
          if (!alive || revision !== authRevision.current) return;
          setRole(nextRole);
        } catch (error) {
          if (!alive || revision !== authRevision.current) return;
          setAuthError(error.message || "Unable to verify account permissions.");
        } finally {
          if (alive && revision === authRevision.current) setLoading(false);
        }
      });
    });

    return () => {
      alive = false;
      authRevision.current += 1;
      listener.subscription.unsubscribe();
    };
  }, []);

  const refreshRole = async () => {
    const revision = ++authRevision.current;
    const isCurrent = () => revision === authRevision.current;
    setLoading(true);
    setAuthError("");
    setRole(null);
    try {
      const { data, error } = await supabase.auth.getUser();
      if (!isCurrent()) return null;
      if (error) throw error;
      const current = data.user ?? null;
      activeUserId.current = current?.id ?? null;
      setUser(current);
      if (!current) return null;
      const nextRole = await resolveUserRole(current);
      if (!isCurrent()) return null;
      setRole(nextRole);
      return nextRole;
    } catch (error) {
      if (!isCurrent()) return null;
      setRole(null);
      setAuthError(error.message || "Unable to verify account permissions.");
      throw error;
    } finally {
      if (isCurrent()) setLoading(false);
    }
  };

  return <AuthContext.Provider value={{
    user, role, loading, authError, refreshRole
  }}>{children}</AuthContext.Provider>;
}

function Login() {
  const [mode, setMode] = useState("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  function changeMode(nextMode) {
    setMode(nextMode);
    setError("");
    setNotice("");
    setPassword("");
    setConfirmPassword("");
  }

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      if (mode === "signup") {
        if (password.length < 8) throw new Error("Use at least 8 characters for your password.");
        if (password !== confirmPassword) throw new Error("The passwords do not match.");

        const { data, error: signUpError } = await supabase.auth.signUp({
          email: email.trim(),
          password,
          options: { emailRedirectTo: `${window.location.origin}/admin` },
        });
        if (signUpError) throw signUpError;

        if (data.session) {
          setNotice("Your account has been created. To access an organisation workspace, an organisation administrator must invite you or activate your membership.");
        } else {
          setNotice("If registration is available for this email, a confirmation message has been sent. Confirm your email, then ask your organisation administrator to invite you or activate your membership.");
        }
        setMode("signup-success");
      } else {
        const { error: signInError } = await supabase.auth.signInWithPassword({
          email: email.trim(), password
        });
        if (signInError) throw signInError;
        window.location.replace("/admin");
      }
    } catch (e) {
      setError(e.message || "Unable to complete the request.");
    } finally {
      setBusy(false);
    }
  }

  const isSignup = mode === "signup";
  const isSignupSuccess = mode === "signup-success";

  return <main className="ac-admin-login-wrap">
    <section className="ac-admin-login">
      <div className="ac-admin-brand">ACOUSTIQ <span>AI</span></div>
      <p className="ac-admin-eyebrow">SECURE PLATFORM ACCESS</p>
      {isSignupSuccess ? <>
        <h1>Check your email</h1>
        <p className="ac-admin-notice">{notice}</p>
        <button type="button" onClick={() => changeMode("signin")}>Return to sign in</button>
      </> : <>
        <h1>{isSignup ? "Create your account" : "Sign in"}</h1>
        <form className="ac-admin-auth-form" onSubmit={submit}>
          <label>Email address<input type="email" autoComplete="username" required value={email} onChange={e => setEmail(e.target.value)} /></label>
          <label>Password<PasswordField autoComplete={isSignup ? "new-password" : "current-password"} minLength={isSignup ? 8 : undefined} required value={password} onChange={e => setPassword(e.target.value)} /></label>
          {isSignup && <label>Confirm password<PasswordField autoComplete="new-password" minLength={8} required value={confirmPassword} onChange={e => setConfirmPassword(e.target.value)} /></label>}
          {error && <p className="ac-admin-error">{error}</p>}
          <button disabled={busy}>{busy ? (isSignup ? "Creating account..." : "Signing in...") : (isSignup ? "Create account" : "Sign in securely")}</button>
        </form>
        {!isSignup && <a className="ac-admin-auth-link" href={`/reset-password${email.trim() ? `?email=${encodeURIComponent(email.trim())}` : ""}`}>Forgot password?</a>}
        <div className="ac-admin-auth-switch">
          {isSignup ? "Already have an account?" : "New to ACOUSTIQ AI?"}
          <button type="button" className="ac-admin-text-button" onClick={() => changeMode(isSignup ? "signin" : "signup")}>
            {isSignup ? "Sign in" : "Sign up"}
          </button>
        </div>
        {isSignup && <p className="ac-admin-auth-help">Creating an account does not automatically grant organisation access. Your organisation administrator must invite you or activate your membership.</p>}
      </>}
    </section>
  </main>;
}

export function LoginPage() {
  return <Login />;
}

export default function AdminGate() {
  const { user, role, loading, authError, refreshRole } = useAcoustiqAuth();

  if (loading) return <div className="ac-admin-loading">Loading secure workspace...</div>;
  if (!user) return <Login />;
  if (role === "platform_owner") return <AdminPortal key={user.id} user={user} />;
  if (role === "customer") return <App key={user.id} user={user} onSignOut={async () => {
    const { error } = await supabase.auth.signOut();
    if (error) throw error;
    window.location.replace("/login");
  }} />;

  return <main className="ac-admin-login-wrap">
    <section className="ac-admin-login">
      <div className="ac-admin-brand">ACOUSTIQ <span>AI</span></div>
      <h1>{role === "invited" ? "Invitation awaiting acceptance" : "Access unavailable"}</h1>
      <p>{role === "invited"
        ? "Open your organisation invitation email and complete its secure acceptance link."
        : role === "suspended"
          ? "Your organisation access is suspended. Contact your organisation administrator."
          : "This account has no active organisation membership or Platform Owner permissions."}</p>
      {authError && <p className="ac-admin-error">{authError}</p>}
      <button onClick={() => refreshRole()}>Refresh access</button>
      <button onClick={() => supabase.auth.signOut()}>Sign out</button>
    </section>
  </main>;
}
