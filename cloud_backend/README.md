# ACOUSTIQ AI Cloud API

The Render service reuses the existing tools/prototype_api.py Motor Assessment V1.1 engine and frozen references under results/integrated_motor_assessment_v1/ and data/field_recordings/healthy/. Do not change DSP algorithms, thresholds, reference data, or assessment outputs without approved numerical-parity validation.

## Runtime

- Build: pip install -r cloud_backend/requirements.txt
- Start: uvicorn cloud_backend.main:app --host 0.0.0.0 --port $PORT
- Health: /api/health
- Python: 3.11.11
- Required environment: SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, ALLOWED_ORIGINS.

The API uses the caller's Supabase JWT for Auth, PostgREST, and private Storage. It does not use a service-role key. Active customer_admin and staff memberships can submit assessments. Active customer_admin, staff, and viewer memberships can read assessment history, subject to the existing tenant RLS policies. The organisation must be active and the asset must belong to that organisation.

Recordings are stored in the private acoustiq-audio bucket at organisation-id/assessment-id/filename. Uploads are limited to 100 MB and validated against their extension, media type, and file signature. Audio decoding uses the same float32 PCM path as the validated field-analysis pipeline; the frozen temporal threshold is loaded as its approved constant. The three original field recordings have passed parity checks against the frozen V1.1 CSV for signature statistics, feature medians, temporal event counts, event duration, occupancy, and threshold. CPU-bound DSP runs in a worker thread.

This API foundation does not complete the cloud migration by itself. The frontend workflows, browser inference, IndexedDB/localStorage persistence, and Monitoring Workflow must be migrated and parity-tested before local processing is removed or production is switched.
