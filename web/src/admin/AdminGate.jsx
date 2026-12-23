import React, { createContext, useContext, useEffect, useState } from "react";
import { supabase } from "./supabase.js";
import AdminPortal from "./AdminPortal.jsx";
import App from "../App.jsx";
import "./admin.css";

const AuthContext = createContext(null);
export function useAcoustiqAuth() { return useContext(AuthContext); }

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [role, setRole] = useState(null);
  const [loading, setLoading] = useState(true);
  const [authError, setAuthError] = useState("");

  async function resolveRole(currentUser) {
    if (!currentUser) { setRole(null); return null; }

    const { data: owner, error: ownerError } = await supabase
      .from("platform_owners").select("user_id")
      .eq("user_id", currentUser.id).maybeSingle();

    if (ownerError) throw ownerError;
    if (owner) { setRole("platform_owner"); return "platform_owner"; }

    const { data: memberships, error } = await supabase
      .from("organization_memberships").select("role,status")
      .eq("user_id", currentUser.id);

    if (error) throw error;

    let next = memberships?.some(m => m.status === "active") ? "customer"
      : memberships?.some(m => m.status === "invited") ? "invited"
      : memberships?.some(m => m.status === "suspended") ? "suspended"
      : "unassigned";

    setRole(next);
    return next;
  }

  useEffect(() => {
    let alive = true;

    async function initialize() {
      try {
        const { data, error } = await supabase.auth.getSession();
        if (error) throw error;
        const current = data.session?.user ?? null;
        if (!alive) return;
        setUser(current);
        await resolveRole(current);
      } catch (e) {
        if (alive) setAuthError(e.message);
      } finally {
        if (alive) setLoading(false);
      }
    }

    initialize();

    const { data: listener } = supabase.auth.onAuthStateChange((_event, session) => {
      const current = session?.user ?? null;
      setUser(current);
      if (!current) { setRole(null); return; }
      queueMicrotask(() => resolveRole(current).catch(e => setAuthError(e.message)));
    });

    return () => { alive = false; listener.subscription.unsubscribe(); };
  }, []);

  return <AuthContext.Provider value={{
    user, role, loading, authError, refreshRole: () => resolveRole(user)
  }}>{children}</AuthContext.Provider>;
}

function Login() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const { error } = await supabase.auth.signInWithPassword({
        email: email.trim(), password
      });
      if (error) throw error;
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  return <main className="ac-admin-login-wrap">
    <form className="ac-admin-login" onSubmit={submit}>
      <div className="ac-admin-brand">ACOUSTIQ <span>AI</span></div>
      <p className="ac-admin-eyebrow">SECURE PLATFORM ACCESS</p>
      <h1>Sign in</h1>
      <label>Email address<input type="email" autoComplete="username" required value={email} onChange={e => setEmail(e.target.value)} /></label>
      <label>Password<input type="password" autoComplete="current-password" required value={password} onChange={e => setPassword(e.target.value)} /></label>
      {error && <p className="ac-admin-error">{error}</p>}
      <button disabled={busy}>{busy ? "Signing in..." : "Sign in securely"}</button>
      <a className="ac-admin-auth-link" href={`/reset-password${email.trim() ? `?email=${encodeURIComponent(email.trim())}` : ""}`}>Forgot password?</a>
    </form>
  </main>;
}

export default function AdminGate() {
  const { user, role, loading, authError, refreshRole } = useAcoustiqAuth();

  if (loading) return <div className="ac-admin-loading">Loading secure workspace...</div>;
  if (!user) return <Login />;
  if (role === "platform_owner") return <AdminPortal user={user} />;
  if (role === "customer") return <App />;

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
