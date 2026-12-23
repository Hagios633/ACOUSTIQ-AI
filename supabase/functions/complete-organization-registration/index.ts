import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function reply(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return reply({ error: "Only POST requests are accepted." }, 405);

  try {
    const url = Deno.env.get("SUPABASE_URL");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!url || !anonKey || !serviceKey) return reply({ error: "Server configuration is incomplete." }, 500);

    const authorization = request.headers.get("Authorization");
    if (!authorization?.startsWith("Bearer ")) return reply({ error: "Authentication required." }, 401);

    const auth = createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: authData, error: authError } = await auth.auth.getUser(authorization.slice(7).trim());
    const user = authData?.user;

    if (authError || !user) return reply({ error: "Invitation session invalid or expired. Sign in again." }, 401);
    if (!user.email_confirmed_at) return reply({ error: "Verify your email before activating organisation access." }, 403);

    const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: activated, error: activationError } = await admin
      .from("organization_memberships")
      .update({ status: "active" })
      .eq("user_id", user.id)
      .eq("status", "invited")
      .select("organization_id,role");

    if (activationError) {
      console.error("Membership activation failed:", activationError);
      return reply({ error: "Could not activate organisation membership.", detail: activationError.message }, 500);
    }

    let memberships = activated ?? [];
    if (memberships.length === 0) {
      const { data, error } = await admin.from("organization_memberships")
        .select("organization_id,role,status")
        .eq("user_id", user.id).eq("status", "active");
      if (error) return reply({ error: "Could not verify organisation access.", detail: error.message }, 500);
      memberships = data ?? [];
    }

    if (memberships.length === 0) {
      return reply({ error: "No pending organisation invitation was found.", code: "NO_PENDING_MEMBERSHIP" }, 409);
    }

    const { error: auditError } = await admin.from("audit_logs").insert({
      actor_id: user.id,
      action: "user_invitation_accepted",
      entity_type: "membership",
      entity_id: user.id,
      details: { activated_organisations: memberships.map(item => item.organization_id) },
    });
    if (auditError) console.error("Invitation acceptance audit warning:", auditError);

    return reply({ success: true, message: "Organisation access activated.", memberships });
  } catch (error) {
    console.error("Registration completion error:", error);
    return reply({ error: "Unexpected registration completion error.", detail: error instanceof Error ? error.message : String(error) }, 500);
  }
});