import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = { "Content-Type": "application/json" };
const BUCKET = "acoustiq-audio";
const RETENTION_DAYS = 60;
const NOTICE_DAYS = 7;
const BATCH_SIZE = 500;

Deno.serve(async (request) => {
  if (request.method !== "POST") {
    return new Response(JSON.stringify({ error: "Method not allowed." }), { status: 405, headers: corsHeaders });
  }

  const url = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const suppliedSecret = request.headers.get("x-retention-secret");
  if (!url || !serviceKey || !suppliedSecret) {
    return new Response(JSON.stringify({ error: "Service configuration or authorization is missing." }), { status: 401, headers: corsHeaders });
  }

  const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: authorized, error: authError } = await admin.rpc(
    "acoustiq_verify_audio_retention_secret",
    { p_secret: suppliedSecret },
  );
  if (authError || authorized !== true) {
    return new Response(JSON.stringify({ error: "Unauthorized." }), { status: 401, headers: corsHeaders });
  }

  const now = new Date();
  const expiryCutoff = new Date(now.getTime() - RETENTION_DAYS * 86400000).toISOString();
  const noticeCutoff = new Date(now.getTime() - (RETENTION_DAYS - NOTICE_DAYS) * 86400000).toISOString();

  const { data: rows, error } = await admin.from("assessments")
    .select("id,organization_id,created_at,audio_storage_path,audio_file_name,result,evidence")
    .not("audio_storage_path", "is", null)
    .lt("created_at", noticeCutoff)
    .order("created_at", { ascending: true })
    .limit(BATCH_SIZE);

  if (error) {
    console.error("Retention assessment query failed:", error);
    return new Response(JSON.stringify({ error: "Could not load retention candidates." }), { status: 500, headers: corsHeaders });
  }

  let noticesCreated = 0;
  let audioDeleted = 0;
  let skippedBaselines = 0;
  let failures = 0;

  for (const row of rows ?? []) {
    const isBaseline =
      (row.result?.workflow === "monitoring" && row.result?.kind === "baseline") ||
      row.evidence?.kind === "monitoring_baseline";
    if (isBaseline) {
      skippedBaselines++;
      continue;
    }

    const createdAt = new Date(row.created_at);
    const expiresAt = new Date(createdAt.getTime() + RETENTION_DAYS * 86400000);
    const isExpired = expiresAt <= now;
    const eventType = isExpired ? "audio_deleted" : "upcoming_deletion";

    if (!isExpired) {
      const { data: inserted, error: eventError } = await admin
        .from("audio_retention_events")
        .upsert({
          organization_id: row.organization_id,
          assessment_id: row.id,
          event_type: eventType,
          expires_at: expiresAt.toISOString(),
        }, { onConflict: "assessment_id,event_type", ignoreDuplicates: true })
        .select("id");

      if (eventError) {
        console.error("Could not create upcoming-deletion notice:", eventError);
        failures++;
        continue;
      }

      if (inserted?.length) {
        const { error: auditError } = await admin.from("audit_logs").insert({
          organization_id: row.organization_id,
          actor_id: null,
          action: "audio_retention_upcoming",
          entity_type: "assessment",
          entity_id: row.id,
          details: {
            assessment_id: row.id,
            audio_file_name: row.audio_file_name,
            expires_at: expiresAt.toISOString(),
            retention_days: RETENTION_DAYS,
            notice_days: NOTICE_DAYS,
          },
        });
        if (auditError) {
          console.error("Could not publish upcoming-deletion notice:", auditError);
          failures++;
        } else {
          noticesCreated++;
        }
      }
      continue;
    }

    const { error: storageError } = await admin.storage.from(BUCKET).remove([row.audio_storage_path]);
    if (storageError) {
      console.error("Audio object deletion failed:", row.id, storageError.message);
      failures++;
      continue;
    }

    const { error: updateError } = await admin.from("assessments")
      .update({ audio_storage_path: null })
      .eq("id", row.id)
      .eq("audio_storage_path", row.audio_storage_path);

    if (updateError) {
      console.error("Audio reference update failed after object removal:", row.id, updateError);
      failures++;
      continue;
    }

    const { error: eventError } = await admin.from("audio_retention_events")
      .upsert({
        organization_id: row.organization_id,
        assessment_id: row.id,
        event_type: "audio_deleted",
        expires_at: expiresAt.toISOString(),
      }, { onConflict: "assessment_id,event_type", ignoreDuplicates: true });
    if (eventError) {
      console.error("Could not record completed audio deletion:", eventError);
      failures++;
      continue;
    }

    const { error: auditError } = await admin.from("audit_logs").insert({
      organization_id: row.organization_id,
      actor_id: null,
      action: "audio_retention_deleted",
      entity_type: "assessment",
      entity_id: row.id,
      details: {
        assessment_id: row.id,
        audio_file_name: row.audio_file_name,
        expired_at: expiresAt.toISOString(),
        retention_days: RETENTION_DAYS,
        assessment_history_retained: true,
      },
    });
    if (auditError) {
      console.error("Could not publish audio deletion audit event:", auditError);
      failures++;
    }
    audioDeleted++;
  }

  return new Response(JSON.stringify({
    success: failures === 0,
    retention_days: RETENTION_DAYS,
    notice_days: NOTICE_DAYS,
    scanned: rows?.length ?? 0,
    notices_created: noticesCreated,
    audio_deleted: audioDeleted,
    baselines_excluded: skippedBaselines,
    failures,
    run_at: now.toISOString(),
  }), { status: failures === 0 ? 200 : 207, headers: corsHeaders });
});
