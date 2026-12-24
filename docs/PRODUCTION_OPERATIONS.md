# ACOUSTIQ AI production operations

This runbook covers the production frontend, cloud API and Supabase data plane. It deliberately separates checks that can be performed without physical equipment from field validation.

## Production components

| Component | Production location | Operational check |
|---|---|---|
| Customer and Admin Portal | https://acoustiq-ai.vercel.app | Vercel production deployment is READY |
| Cloud processing API | https://acoustiq-ai-api.onrender.com | `GET /api/health` returns `status: ready` and both engines report ready |
| Authentication, database and private audio storage | Supabase project `susuqhoznhpgognynubp` | Supabase project status ACTIVE_HEALTHY; review Auth, database and Storage logs |

The Render service uses the `cloud-backend-foundation` branch, has automatic deploys disabled, and is configured with `/api/health` as its health check. Production API releases therefore require an explicit deploy after the branch is updated. The service currently uses Render's Free plan; expect cold starts after inactivity and do not treat first-request latency as steady-state latency.

## Routine release procedure

1. Merge reviewed code into GitHub `main` only after the GitHub Actions frontend and cloud API jobs pass.
2. For backend changes, fast-forward `cloud-backend-foundation` to the reviewed main commit.
3. Trigger a Render deploy and wait for the deployment to report succeeded.
4. Check the Render health endpoint and verify engine identifiers, model readiness and frozen V1.1 references.
5. Confirm Vercel production points to the same reviewed main commit for frontend changes.
6. Review recent Render app logs for errors and confirm no unexpected Supabase Auth, PostgREST or Storage failures.
7. Do not change the DSP model, V1.1 thresholds, frozen reference data or assessment interpretation during an infrastructure release.

## Access and data controls

- The API verifies Supabase user JWTs and forwards the caller token to PostgREST and private Storage. Do not add a service-role key to the Render runtime.
- Customer admins and staff can register equipment and submit recordings; viewers are read-only.
- Equipment archiving is customer-admin-only. Monitoring baselines can only be written by the baseline recording workflow RPC.
- Supabase RLS policies enforce organisation boundaries for organisations, memberships, assets, assessments and private audio objects.
- The `acoustiq-audio` bucket is private with a 100 MiB upload limit. Audio object paths are checked against the assessment and organisation membership.
- Platform Owner-only shared dashboard image writes remain protected by database and Storage policies.
- `handle_new_auth_user()` is a trigger function and direct RPC execution has been revoked from public, anon and authenticated roles.
- The authenticated SECURITY DEFINER helpers retained in the security advisor are intentional: they are used by RLS policies or the authenticated cloud API RPCs and are explicitly granted only to authenticated users, not anon.
- The Supabase security advisor still reports leaked-password protection disabled. Enable it in Supabase Dashboard → Authentication → Settings → Password Security. This is an Auth project setting, not a SQL migration.

## Monitoring and incident response

### Normal checks

- Render health check path: `/api/health`.
- Render deploy failure notifications: service notification setting is currently `default`.
- Review Render app logs after deploy and when users report failed uploads or processing.
- Review Supabase Auth, Postgres and Storage logs for rejected requests, permission failures and failed writes.
- Review Supabase security/performance advisors after schema or policy changes.
- Vercel production deployment status should be READY and the production alias should resolve to the latest reviewed main commit.

### If processing fails

1. Check the Render deployment and `/api/health`.
2. Inspect Render app logs for the request failure. The API returns generic client errors and avoids exposing internal database details.
3. Check Supabase Auth logs for invalid/expired JWTs.
4. Check Postgres logs for RLS/RPC errors and Storage logs for upload policy failures.
5. Confirm the customer's organisation is active and their membership is active.
6. Do not change thresholds or model files to resolve infrastructure failures.

### Backups and recovery

- **Raw audio retention is 60 days** from the assessment record's creation time. A daily Supabase scheduled job checks for upcoming expiry and expired objects.
- Seven days before expiry, an `audio_retention_upcoming` audit event is written for the organisation; customer administrators can review it in the organisation audit log.
- At 60 days, only the original object in the private `acoustiq-audio` bucket is deleted. The assessment row, result, evidence, measurements, history and audit trail remain.
- Monitoring baseline recordings (`workflow=monitoring, kind=baseline`) are excluded and retained as reference material.
- Deletion runs through the service-role-only retention Edge Function. A separate random secret is stored in Supabase Vault; the daily `pg_cron` job passes it through `pg_net`. The function validates the secret before accessing data.
- The scheduled function processes up to 500 assessment records per run. Review its invocation logs and the `audio_retention_events` table after deployment.
- Assessment rows imported from older local clients without a cloud audio object are not affected.
- Assessment rows and results remain available after audio expiry; the audio download is no longer available after expiry.
- Assessment rows, results, evidence and audio object references are stored in Supabase.
- Legacy browser records are not deleted by the migration process; they remain a local backup until the customer confirms migration.
- Equipment archive is a soft archive; it does not delete assessment history.
- Before destructive database or Storage maintenance, confirm a current Supabase backup/restore point in the Supabase dashboard and record the restore point.
- A full restore drill has not yet been performed. Do not claim disaster recovery has been tested until a restore has been verified.

## Invitation email operations

The Admin Portal calls the `admin-invite-user` Edge Function, which creates Supabase Auth invitations and uses Supabase Auth email delivery for invitation/resend links. Set the Edge Function secret `APP_URL` to `https://acoustiq-ai.vercel.app`; the code fallback is `http://localhost:5173`, so the production redirect must be verified in the deployed function secrets. Also confirm the Supabase Auth redirect URL allowlist includes the production `/accept-invite` and `/reset-password` routes. Code deployment alone does not prove inbox delivery. Before onboarding external customers, send one controlled invitation to an inbox you can access, confirm receipt, follow the link, set a password, and confirm the membership activates. Verify Supabase custom SMTP and sender-domain settings if delivery is delayed or rejected.

## Tests that do not need physical equipment

Run from the repository root:

```bash
cd web
npm ci
npm test
npm run build
cd ..
python -m pip install -r cloud_backend/requirements.txt
python -m compileall -q cloud_backend tools ml/stetho
SUPABASE_URL=https://example.supabase.co SUPABASE_PUBLISHABLE_KEY=ci-placeholder PYTHONPATH=. python -m unittest cloud_backend.test_security -v
```

GitHub Actions runs frontend tests/build and cloud API syntax/security tests on pull requests and pushes to main. The test suite includes unsupported audio file rejection, filename sanitization, missing/invalid authentication, viewer write denial, staff asset-update denial, baseline metadata protection and archived-asset access denial.

## Deferred field acceptance tests

These tests are intentionally deferred until actual machines are available:

- Capture a healthy baseline from a real motor/pump/fan through the production app.
- Run a subsequent recording and confirm the cloud result, evidence, audio reference and history.
- Repeat under stable recording conditions to check repeatability.
- Compare the diagnosis with physical inspection/maintenance findings.
- Validate actual microphone placement, noise sensitivity and Android/iPhone capture quality.

Until these tests are completed, simulated rig and benchmark results must not be presented as real-world field validation.
