import { createClient } from "@supabase/supabase-js";

const url = "https://susuqhoznhpgognynubp.supabase.co";
const key = "sb_publishable_tpp5mmtElePCZxeUt0coiw_ut-U3sfE";

export const supabase = createClient(url, key, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
  },
});
