import React, {
  createContext,
  useContext,
  useEffect,
  useState,
} from "react";

import { supabase } from "./supabase.js";
import AdminPortal from "./AdminPortal.jsx";
import "./admin.css";

const AuthContext = createContext(null);

export function useAcoustiqAuth() {
  return useContext(AuthContext);
}

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [role, setRole] = useState(null);
  const [loading, setLoading] = useState(true);
  const [authError, setAuthError] = useState("");

  async function resolveRole(currentUser) {
    if (!currentUser) {
      setRole(null);
      return;
    }

    const { data, error } = await supabase
      .from("platform_owners")
      .select("user_id")
      .eq("user_id", currentUser.id)
      .maybeSingle();

    if (error) throw error;

    setRole(data ? "platform_owner" : "unassigned");
  }

  useEffect(() => {
    let alive = true;

    async function initialize() {
      try {
        const { data, error } = await supabase.auth.getSession();
        if (error) throw error;

        const currentUser = data.session?.user ?? null;

        if (!alive) return;

        setUser(currentUser);
        await resolveRole(currentUser);
      } catch (error) {
        if (alive) setAuthError(error.message);
      } finally {
        if (alive) setLoading(false);
      }
    }

    initialize();

    const { data: listener } = supabase.auth.onAuthStateChange(
      (_event, session) => {
        const currentUser = session?.user ?? null;
        setUser(currentUser);

        if (!currentUser) {
          setRole(null);
          return;
        }

        queueMicrotask(() => {
          resolveRole(currentUser).catch(error => {
            setAuthError(error.message);
          });
        });
      }
    );

    return () => {
      alive = false;
      listener.subscription.unsubscribe();
    };
  }, []);

  return (
    <AuthContext.Provider value={{
      user,
      role,
      loading,
      authError,
      refreshRole: () => resolveRole(user),
    }}>
      {children}
    </AuthContext.Provider>
  );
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
        email: email.trim(),
        password,
      });

      if (error) throw error;
    } catch (error) {
      setError(error.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="ac-admin-login-wrap">
      <form className="ac-admin-login" onSubmit={submit}>
        <div className="ac-admin-brand">ACOUSTIQ <span>AI</span></div>
        <p className="ac-admin-eyebrow">SECURE PLATFORM ACCESS</p>
        <h1>Platform Owner Login</h1>

        <label>
          Email address
          <input
            type="email"
            autoComplete="username"
            required
            value={email}
            onChange={e => setEmail(e.target.value)}
          />
        </label>

        <label>
          Password
          <input
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={e => setPassword(e.target.value)}
          />
        </label>

        {error && <p className="ac-admin-error">{error}</p>}

        <button disabled={busy}>
          {busy ? "Signing in..." : "Sign in securely"}
        </button>
      </form>
    </main>
  );
}

export default function AdminGate() {
  const { user, role, loading, authError, refreshRole } =
    useAcoustiqAuth();

  if (loading) {
    return <div className="ac-admin-loading">Loading secure workspace...</div>;
  }

  if (!user) return <Login />;

  if (role === "platform_owner") {
    return <AdminPortal user={user} />;
  }

  return (
    <main className="ac-admin-login-wrap">
      <section className="ac-admin-login">
        <div className="ac-admin-brand">ACOUSTIQ <span>AI</span></div>
        <h1>Access restricted</h1>
        <p>This account does not have Platform Owner permissions.</p>
        {authError && <p className="ac-admin-error">{authError}</p>}

        <button onClick={() => refreshRole()}>
          Refresh permissions
        </button>

        <button onClick={() => supabase.auth.signOut()}>
          Sign out
        </button>
      </section>
    </main>
  );
}
