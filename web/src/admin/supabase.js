import { createClient } from "@supabase/supabase-js";

const url = "https://susuqhoznhpgognynubp.supabase.co";
const key = "sb_publishable_tpp5mmtElePCZxeUt0coiw_ut-U3sfE";

// sessionStorage keeps credentials within this tab across reloads and excludes
// localStorage and other tabs. A per-tab storage key also isolates Supabase's
// BroadcastChannel (which otherwise broadcasts even with sessionStorage).
const tabKeyName = "acoustiq.auth.tab-key.v1";
let tabKey = window.sessionStorage.getItem(tabKeyName);
if (!tabKey) {
  tabKey = crypto.randomUUID();
  window.sessionStorage.setItem(tabKeyName, tabKey);
}

export const supabase = createClient(url, key, {
  auth: {
    storage: window.sessionStorage,
    storageKey: `acoustiq.auth.v1.${tabKey}`,
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
  },
});
