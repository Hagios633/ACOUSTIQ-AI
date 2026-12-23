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

function normaliseRole(value: unknown): string {
  const role = String(value ?? "").trim().toLowerCase().replace(/[\s-]+/g, "_");
  const aliases: Record<string, string> = {
    admin: "customer_admin",
    customeradmin: "customer_admin",
    customer_admin: "customer_admin",
    staff: "staff",
    viewer: "viewer",
  };
  return aliases[role] ?? role;
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return reply({ error: "Only POST requests are accepted." }, 405);

  try {
    const url = Deno.env.get("SUPABASE_URL");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");

    if (!url || !anonKey || !serviceKey) {
      return reply({ error: "Server configuration is incomplete.", code: "MISSING_SERVER_CONFIGURATION" }, 500);
    }

    const authorization = request.headers.get("Authorization");
    if (!authorization?.startsWith("Bearer ")) return reply({ error: "Authentication required." }, 401);

    const authClient = createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: authData, error: authError } = await authClient.auth.getUser(authorization.slice(7).trim());

    if (authError || !authData.user) {
      return reply({ error: "Your login session is invalid or expired. Sign in again.", detail: authError?.message }, 401);
    }

    const actor = authData.user;
    const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });

    const { data: owner, error: ownerError } = await admin
      .from("platform_owners").select("user_id").eq("user_id", actor.id).maybeSingle();

    if (ownerError) return reply({ error: "Platform Owner verification failed.", detail: ownerError.message }, 500);
    if (!owner) return reply({ error: "Only the Platform Owner can invite organisation users." }, 403);

    let body: { email?: string; organization_id?: string; role?: string };
    try { body = await request.json(); }
    catch { return reply({ error: "Invalid JSON request body." }, 400); }

    const email = String(body.email ?? "").trim().toLowerCase();
    const organizationId = String(body.organization_id ?? "").trim();
    const role = normaliseRole(body.role);

    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return reply({ error: "Enter a valid email address.", code: "INVALID_EMAIL" }, 400);
    }
    if (!organizationId) return reply({ error: "Select an organisation.", code: "MISSING_ORGANISATION" }, 400);
    if (!["customer_admin", "staff", "viewer"].includes(role)) {
      return reply({ error: `Unsupported role: ${String(body.role)}.`, code: "INVALID_ROLE" }, 400);
    }

    const { data: organisation, error: orgError } = await admin
      .from("organizations").select("id,name,status").eq("id", organizationId).maybeSingle();

    if (orgError) return reply({ error: "Could not verify the selected organisation.", detail: orgError.message }, 500);
    if (!organisation) return reply({ error: "The selected organisation could not be found." }, 404);

    const orgStatus = String(organisation.status ?? "").trim().toLowerCase();
    if (["suspended", "inactive", "disabled", "archived"].includes(orgStatus)) {
      return reply({ error: "This organisation is suspended or inactive." }, 409);
    }

    let existingUser: { id: string; email?: string } | null = null;
    let page = 1;
    const perPage = 1000;

    while (true) {
      const { data, error } = await admin.auth.admin.listUsers({ page, perPage });
      if (error) return reply({ error: "Could not check existing user accounts.", detail: error.message }, 500);
      existingUser = data.users.find(user => user.email?.toLowerCase() === email) ?? null;
      if (existingUser || data.users.length < perPage) break;
      page++;
    }

    let userId = existingUser?.id ?? null;

    if (userId) {
      const { data: membership, error } = await admin
        .from("organization_memberships")
        .select("user_id,role,status")
        .eq("organization_id", organizationId)
        .eq("user_id", userId)
        .maybeSingle();

      if (error) return reply({ error: "Could not check existing membership.", detail: error.message }, 500);
      if (membership) {
        return reply({
          error: "This user already belongs to the selected organisation.",
          existing_role: membership.role,
          existing_status: membership.status,
          code: "MEMBERSHIP_EXISTS",
        }, 409);
      }
    }

    let invitationCreated = false;

    if (!userId) {
      const appUrl = (Deno.env.get("APP_URL") ?? "http://localhost:5173").replace(/\/+$/, "");
      const { data, error } = await admin.auth.admin.inviteUserByEmail(email, {
        redirectTo: `${appUrl}/admin`,
        data: {
          invited_by: actor.id,
          organization_id: organizationId,
          organization_name: organisation.name,
          organization_role: role,
        },
      });

      if (error || !data.user) {
        console.error("Supabase invitation error:", error);
        return reply({
          error: error?.message ?? "Supabase did not create the invitation.",
          code: "AUTH_INVITATION_FAILED",
          detail: error?.status ? `Supabase Auth status: ${error.status}` : undefined,
        }, 400);
      }

      userId = data.user.id;
      invitationCreated = true;
    }

    const { error: membershipError } = await admin
      .from("organization_memberships")
      .insert({ organization_id: organizationId, user_id: userId, role, status: "invited" });

    if (membershipError) {
      console.error("Membership insertion error:", membershipError);
      return reply({
        error: "Auth account was found or invited, but membership creation failed.",
        detail: membershipError.message,
        code: "MEMBERSHIP_INSERT_FAILED",
        user_id: userId,
        invitation_created: invitationCreated,
      }, 500);
    }

    const { error: auditError } = await admin.from("audit_logs").insert({
      actor_id: actor.id,
      action: "user_invited",
      entity_type: "membership",
      entity_id: userId,
      details: { email, organization_id: organizationId, organization_name: organisation.name, role, invitation_created: invitationCreated },
    });
    if (auditError) console.error("Audit log warning:", auditError);

    return reply({
      success: true,
      message: invitationCreated ? "Invitation email sent and organisation membership created." : "Existing user added to the organisation.",
      user_id: userId,
      email,
      organization_id: organizationId,
      organization_name: organisation.name,
      role,
      invitation_created: invitationCreated,
    });
  } catch (error) {
    console.error("Unexpected invitation error:", error);
    return reply({
      error: "Unexpected invitation processing error.",
      detail: error instanceof Error ? error.message : String(error),
      code: "UNEXPECTED_ERROR",
    }, 500);
  }
});
