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
    const actor = authData?.user;
    if (authError || !actor) return reply({ error: "Your login session is invalid or expired." }, 401);

    const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: owner, error: ownerError } = await admin.from("platform_owners")
      .select("user_id").eq("user_id", actor.id).maybeSingle();
    if (ownerError) return reply({ error: "Platform Owner verification failed.", detail: ownerError.message }, 500);
    if (!owner) return reply({ error: "Only the Platform Owner can invite organisation users." }, 403);

    const body = await request.json();
    const email = String(body.email ?? "").trim().toLowerCase();
    const organizationId = String(body.organization_id ?? "").trim();
    const role = String(body.role ?? "").trim().toLowerCase().replace(/[\\s-]+/g, "_");
    if (!email || !/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(email)) return reply({ error: "Enter a valid email address." }, 400);
    if (!organizationId) return reply({ error: "Select an organisation." }, 400);
    if (!["customer_admin", "staff", "viewer"].includes(role)) return reply({ error: "Unsupported organisation role." }, 400);

    const { data: organisation, error: orgError } = await admin.from("organizations")
      .select("id,name,status").eq("id", organizationId).maybeSingle();
    if (orgError) return reply({ error: "Could not verify the organisation.", detail: orgError.message }, 500);
    if (!organisation) return reply({ error: "Organisation not found." }, 404);
    if (["suspended", "inactive", "disabled", "archived"].includes(String(organisation.status ?? "").toLowerCase())) {
      return reply({ error: "This organisation is inactive." }, 409);
    }

    let existingUser = null;
    let page = 1;
    while (true) {
      const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 1000 });
      if (error) return reply({ error: "Could not check existing accounts.", detail: error.message }, 500);
      existingUser = data.users.find(u => u.email?.toLowerCase() === email) ?? null;
      if (existingUser || data.users.length < 1000) break;
      page++;
    }

    let userId = existingUser?.id ?? null;
    if (userId) {
      const { data: membership, error } = await admin.from("organization_memberships")
        .select("user_id,role,status").eq("organization_id", organizationId)
        .eq("user_id", userId).maybeSingle();
      if (error) return reply({ error: "Could not check existing membership.", detail: error.message }, 500);
      if (membership) return reply({
        error: "This user already belongs to the selected organisation.",
        existing_role: membership.role, existing_status: membership.status, code: "MEMBERSHIP_EXISTS"
      }, 409);
    }

    let invitationCreated = false;
    if (!userId) {
      const appUrl = (Deno.env.get("APP_URL") ?? "http://localhost:5173").replace(/\\/+$/, "");
      const { data, error } = await admin.auth.admin.inviteUserByEmail(email, {
        redirectTo: \`\${appUrl}/accept-invite\`,
        data: {
          invited_by: actor.id,
          organization_id: organizationId,
          organization_name: organisation.name,
          organization_role: role,
        },
      });
      if (error || !data.user) {
        console.error("Supabase invitation error:", error);
        return reply({ error: error?.message ?? "Supabase did not create the invitation.", code: "AUTH_INVITATION_FAILED" }, 400);
      }
      userId = data.user.id;
      invitationCreated = true;
    }

    const { error: membershipError } = await admin.from("organization_memberships")
      .insert({ organization_id: organizationId, user_id: userId, role, status: "invited" });
    if (membershipError) return reply({
      error: "Auth account was created or found, but membership creation failed.",
      detail: membershipError.message, code: "MEMBERSHIP_INSERT_FAILED", user_id: userId
    }, 500);

    const { error: auditError } = await admin.from("audit_logs").insert({
      actor_id: actor.id, action: "user_invited", entity_type: "membership", entity_id: userId,
      details: { email, organization_id: organizationId, organization_name: organisation.name, role, invitation_created: invitationCreated }
    });
    if (auditError) console.error("Invitation audit warning:", auditError);

    return reply({
      success: true,
      message: invitationCreated ? "Invitation email sent and membership created." : "Existing user added to the organisation.",
      user_id: userId, email, organization_id: organizationId, organization_name: organisation.name,
      role, invitation_created: invitationCreated
    });
  } catch (error) {
    console.error("Invitation processing error:", error);
    return reply({ error: "Unexpected invitation processing error.", detail: error instanceof Error ? error.message : String(error) }, 500);
  }
});
