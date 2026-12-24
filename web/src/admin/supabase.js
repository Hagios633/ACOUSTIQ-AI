import { createClient } from "@supabase/supabase-js";

const url = "https://susuqhoznhpgognynubp.supabase.co";
const key = "sb_publishable_tpp5mmtElePCZxeUt0coiw_ut-U3sfE";

// sessionStorage is isolated per tab. Map the SDK's storage key to one stable
// per-tab entry so a reload restores this tab's session. The SDK storageKey is
// deliberately fresh on every document load: it isolates Supabase's
// BroadcastChannel even when a browser duplicates a tab and clones its
// sessionStorage contents.
const sessionStorageKey = "acoustiq.auth.session.v1";
const tabChannelKey = `acoustiq.auth.channel.v1.${crypto.randomUUID()}`;

const tabSessionStorage = {
  getItem: () => window.sessionStorage.getItem(sessionStorageKey),
  setItem: (_key, value) => window.sessionStorage.setItem(sessionStorageKey, value),
  removeItem: () => window.sessionStorage.removeItem(sessionStorageKey),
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
