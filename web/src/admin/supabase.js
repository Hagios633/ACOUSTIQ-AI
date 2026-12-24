import { createClient } from "@supabase/supabase-js";

const url = "https://susuqhoznhpgognynubp.supabase.co";
const key = "sb_publishable_tpp5mmtElePCZxeUt0coiw_ut-U3sfE";

// Store credentials in this tab's sessionStorage. Keep the PKCE verifier
// separate from the session because Supabase uses the storage adapter for both.
const sessionStorageKey = "acoustiq.auth.session.v1";
const codeVerifierStorageKey = "acoustiq.auth.pkce.v1";

// A fresh SDK storageKey on every document load isolates Supabase's
// BroadcastChannel, including when a browser duplicates a tab and clones its
// sessionStorage. The adapter maps SDK keys to stable per-tab storage entries,
// so the current tab's session and PKCE verifier survive reloads.
const tabChannelKey = `acoustiq.auth.channel.v1.${crypto.randomUUID()}`;
const storageKeyFor = (key) => key.endsWith("-code-verifier")
  ? codeVerifierStorageKey
  : sessionStorageKey;

const tabSessionStorage = {
  getItem: (key) => window.sessionStorage.getItem(storageKeyFor(key)),
  setItem: (key, value) => window.sessionStorage.setItem(storageKeyFor(key), value),
  removeItem: (key) => window.sessionStorage.removeItem(storageKeyFor(key)),
};

export const supabase = createClient(url, key, {
  auth: {
    storage: tabSessionStorage,
    storageKey: tabChannelKey,
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
  },
});
