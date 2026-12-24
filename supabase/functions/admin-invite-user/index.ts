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
  if (request.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (request.method !== "POST") {
    return reply({ error: "Only POST requests are accepted." }, 405);
  }

  try {
    const url = Deno.env.get("SUPABASE_URL");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");

    if (!url || !anonKey || !serviceKey) {
      return reply({ error: "Server configuration is incomplete." }, 500);
    }

    const authorization = request.headers.get("Authorization");
    if (!authorization?.startsWith("Bearer ")) {
      return reply({ error: "Authentication required." }, 401);
    }

    const auth = createClient(url, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const { data: authData, error: authError } =
      await auth.auth.getUser(authorization.slice(7).trim());

    const actor = authData?.user;

    if (authError || !actor) {
      return reply({ error: "Your login session is invalid or expired." }, 401);
    }

    const admin = createClient(url, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const { data: owner, error: ownerError } = await admin
      .from("platform_owners")
      .select("user_id")
      .eq("user_id", actor.id)
      .maybeSingle();

    if (ownerError) {
      return reply({ error: "Platform Owner verification failed." }, 500);
    }

    if (!owner) {
      return reply({ error: "Only the Platform Owner can manage invitations." }, 403);
    }

    const body = await request.json();
    const action = String(body.action ?? "invite").trim().toLowerCase();
    const organizationId = String(body.organization_id ?? "").trim();

    if (!organizationId) {
      return reply({ error: "Select an organisation." }, 400);
    }

    if (!["invite", "resend"].includes(action)) {
      return reply({ error: "Unsupported invitation action." }, 400);
    }

    const appUrl = (Deno.env.get("APP_URL") ?? "https://acoustiq-ai.vercel.app")
      .replace(/\/+$/, "");

    const redirectTo = `${appUrl}/accept-invite`;

    const { data: organisation, error: orgError } = await admin
      .from("organizations")
      .select("id,name,status")
      .eq("id", organizationId)
      .maybeSingle();

    if (orgError) {
      return reply({ error: "Could not verify the organisation." }, 500);
    }

    if (!organisation) {
      return reply({ error: "Organisation not found." }, 404);
    }

    if (["suspended", "inactive", "disabled", "archived"].includes(
      String(organisation.status ?? "").toLowerCase()
    )) {
      return reply({ error: "This organisation is inactive." }, 409);
    }

    // RESEND EXISTING PENDING INVITATION
    if (action === "resend") {
      const userId = String(body.user_id ?? "").trim();

      if (!userId) {
        return reply({ error: "Invitation user is missing." }, 400);
      }

      const { data: membership, error: membershipError } = await admin
        .from("organization_memberships")
        .select("user_id,role,status")
        .eq("organization_id", organizationId)
        .eq("user_id", userId)
        .maybeSingle();

      if (membershipError) {
        return reply({ error: "Could not verify the invitation." }, 500);
      }

      if (!membership || membership.status !== "invited") {
        return reply({
          error: "Only pending invitations can be resent. Active and suspended memberships are unchanged.",
        }, 409);
      }

      const { data: userResult, error: userError } =
        await admin.auth.admin.getUserById(userId);

      if (userError || !userResult.user?.email) {
        return reply({ error: "Could not find the invited account." }, 404);
      }

      const email = userResult.user.email;

      // Unconfirmed accounts receive a new signup confirmation.
      // Confirmed accounts receive a password-setup/recovery link.
      const sendResult = userResult.user.email_confirmed_at
        ? await auth.auth.resetPasswordForEmail(email, { redirectTo })
        : await auth.auth.resend({
            type: "signup",
            email,
            options: { emailRedirectTo: redirectTo },
          });

      if (sendResult.error) {
        return reply({
          error: sendResult.error.message,
          code: "INVITATION_RESEND_FAILED",
        }, 400);
      }

      const { error: auditError } = await admin.from("audit_logs").insert({
        actor_id: actor.id,
        action: "user_invitation_resent",
        entity_type: "membership",
        entity_id: userId,
        details: {
          email,
          organization_id: organizationId,
          role: membership.role,
        },
      });

      if (auditError) console.error("Resend audit warning:", auditError);

      return reply({
        success: true,
        message: "Registration link resent.",
        email,
        user_id: userId,
      });
    }

    // NEW INVITATION
    const email = String(body.email ?? "").trim().toLowerCase();
    const role = String(body.role ?? "")
      .trim()
      .toLowerCase()
      .replace(/[\s-]+/g, "_");

    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return reply({ error: "Enter a valid email address." }, 400);
    }

    if (!["customer_admin", "staff", "viewer"].includes(role)) {
      return reply({ error: "Unsupported organisation role." }, 400);
    }

    let existingUser = null;
    let page = 1;

    while (true) {
      const { data, error } = await admin.auth.admin.listUsers({
        page,
        perPage: 1000,
      });

      if (error) {
        return reply({ error: "Could not check existing accounts." }, 500);
      }

      existingUser =
        data.users.find(u => u.email?.toLowerCase() === email) ?? null;

      if (existingUser || data.users.length < 1000) break;
      page++;
    }

    if (existingUser) {
      const { data: membership, error } = await admin
        .from("organization_memberships")
        .select("user_id,role,status")
        .eq("organization_id", organizationId)
        .eq("user_id", existingUser.id)
        .maybeSingle();

      if (error) {
        return reply({ error: "Could not check existing membership." }, 500);
      }

      if (membership) {
        return reply({
          error: membership.status === "invited"
            ? "This user already has a pending invitation. Use Resend Invitation."
            : "This user already has a membership in this organisation.",
          code: membership.status === "invited"
            ? "INVITATION_EXISTS"
            : "MEMBERSHIP_EXISTS",
        }, 409);
      }

      const { error: insertError } = await admin
        .from("organization_memberships")
        .insert({
          organization_id: organizationId,
          user_id: existingUser.id,
          role,
          status: "invited",
        });

      if (insertError) {
        return reply({
          error: "Could not create the organisation invitation.",
          detail: insertError.message,
        }, 500);
      }

      const sendResult = existingUser.email_confirmed_at
        ? await auth.auth.resetPasswordForEmail(email, { redirectTo })
        : await auth.auth.resend({
            type: "signup",
            email,
            options: { emailRedirectTo: redirectTo },
          });

      if (sendResult.error) {
        await admin.from("organization_memberships")
          .delete()
          .eq("organization_id", organizationId)
          .eq("user_id", existingUser.id)
          .eq("status", "invited");

        return reply({
          error: sendResult.error.message,
          code: "INVITATION_EMAIL_FAILED",
        }, 400);
      }

      return reply({
        success: true,
        message: "Registration link sent.",
        user_id: existingUser.id,
        email,
      });
    }

    const { data: invited, error: inviteError } =
      await admin.auth.admin.inviteUserByEmail(email, {
        redirectTo,
        data: {
          invited_by: actor.id,
          organization_id: organizationId,
          organization_name: organisation.name,
          organization_role: role,
        },
      });

    if (inviteError || !invited.user) {
      return reply({
        error: inviteError?.message ?? "Supabase did not create the invitation.",
        code: "AUTH_INVITATION_FAILED",
      }, 400);
    }

    const { error: membershipError } = await admin
      .from("organization_memberships")
      .insert({
        organization_id: organizationId,
        user_id: invited.user.id,
        role,
        status: "invited",
      });

    if (membershipError) {
      return reply({
        error: "Invitation was sent, but membership creation failed.",
        detail: membershipError.message,
        user_id: invited.user.id,
      }, 500);
    }

    const { error: auditError } = await admin.from("audit_logs").insert({
      actor_id: actor.id,
      action: "user_invited",
      entity_type: "membership",
      entity_id: invited.user.id,
      details: {
        email,
        organization_id: organizationId,
        organization_name: organisation.name,
        role,
      },
    });

    if (auditError) console.error("Invitation audit warning:", auditError);

    return reply({
      success: true,
      message: "Invitation email sent.",
      user_id: invited.user.id,
      email,
    });
  } catch (error) {
    console.error("Invitation processing error:", error);

    return reply({
      error: "Unexpected invitation processing error.",
      detail: error instanceof Error ? error.message : String(error),
    }, 500);
  }
});
