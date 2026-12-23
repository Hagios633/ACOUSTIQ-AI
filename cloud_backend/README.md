# ACOUSTIQ AI Cloud API

Render hosts the authenticated API and reuses the validated scientific implementations. Motor Assessment V1.1 uses tools/prototype_api.py and its frozen references. Monitoring Workflow uses ml/stetho, the existing stetho_ae.onnx model, and the same log-mel, physics, and health-fusion behavior as the browser pipeline.

## Runtime

- Build: pip install -r cloud_backend/requirements.txt
- Start: uvicorn cloud_backend.main:app --host 0.0.0.0 --port $PORT
- Health: /api/health
- Python: 3.11.11
- Required environment: SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, ALLOWED_ORIGINS.
- Storage: private Supabase bucket acoustiq-audio, path organisation-id/assessment-id/filename.

## API

- GET /api/organizations — active organisations and the caller's membership role.
- GET, POST /api/assets — tenant-scoped equipment register.
- PATCH /api/assets/{asset_id} — update asset or archive it without deleting assessment history.
- POST /api/assessments — Motor Assessment V1.1.
- POST /api/monitoring/baseline — create and persist a healthy Monitoring Workflow baseline.
- POST /api/monitoring/check — run the ONNX autoencoder and physics assessment against the saved baseline.
- GET /api/assessments — tenant-scoped assessment history.
- POST /api/assessments/import — idempotent migration of previous device Monitoring Workflow summaries.
- POST /api/assessments/import-motor — idempotent migration of previous device Motor Assessment results.
- GET /api/health — deployment and frozen-reference health.

The two import routes accept only validated legacy result shapes, are idempotent by legacy record ID, and do not upload or invent missing historical audio. Device data remains in the browser as a backup after migration.

The API uses the caller's Supabase JWT for Auth, PostgREST, and private Storage. It does not use a service-role key. Active customer_admin and staff memberships can create or update assets and submit assessments. Active customer_admin, staff, and viewer memberships can read assets and assessment history, subject to the existing tenant RLS policies. The organisation must be active and the asset must belong to that organisation.

Uploads are limited to 100 MB and validated against extension, media type, and file signature. Audio decoding and DSP run in worker threads. Monitoring inference uses ONNX Runtime CPU with one intra-op thread. No local DSP algorithm, threshold, or reference baseline is intentionally changed.

## Validation boundary

The Motor Assessment engine passed numerical checks against all three frozen V1.1 field recordings. Monitoring Workflow was compared with the existing browser WASM pipeline on baseline, imbalance, bearing, and blocked demo recordings: labels, health scores, rule ordering/severity, and evidence match within the established numerical tolerance.

The cloud API is deployed on a feature branch for staging. The frontend still needs migration to cloud assets, baselines, monitoring checks, and assessment history. Do not remove browser processing dependencies or switch the production frontend until authenticated tenant/RLS, Storage, end-to-end, and production-build tests pass.
