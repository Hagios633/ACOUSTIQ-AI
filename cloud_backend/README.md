# ACOUSTIQ AI Cloud API

The production cloud API is hosted on Render and serves the authenticated customer workspace. It reuses the validated Motor Assessment V1.1 implementation and the existing Stetho Monitoring Workflow model, thresholds, physics rules and frozen references without changing their scientific behavior.

## Production service

- API base: `https://acoustiq-ai-api.onrender.com`
- Health endpoint: `GET /api/health` (public; reports service and engine readiness only)
- Frontend: `https://acoustiq-ai.vercel.app`
- Runtime: Python 3.11, FastAPI, Uvicorn
- Deployment blueprint: `render.yaml`
- Start command: `uvicorn cloud_backend.main:app --host 0.0.0.0 --port $PORT`
- Dependencies: `cloud_backend/requirements.txt`

### Render environment variables

Set these in the Render service environment. Never commit their values:

| Variable | Purpose |
|---|---|
| `SUPABASE_URL` | Supabase project URL |
| `SUPABASE_PUBLISHABLE_KEY` | Publishable/anon key used with the caller's JWT |
| `ALLOWED_ORIGINS` | Comma-separated production and approved development origins |

The API deliberately does **not** use a Supabase service-role key. Each request verifies the caller's Supabase access token and passes that same JWT to Auth, PostgREST and private Storage so database/storage RLS remains in force.

## API routes

| Route | Access | Purpose |
|---|---|---|
| `GET /api/health` | Public | Service, model and frozen-reference readiness |
| `GET /api/organizations` | Authenticated member | Active organisations and membership roles |
| `GET /api/assets` | Authenticated member | Tenant-scoped active equipment |
| `POST /api/assets` | Customer admin / staff | Register equipment |
| `PATCH /api/assets/{asset_id}` | Customer admin | Update or archive an asset |
| `POST /api/assessments` | Customer admin / staff | Motor Assessment V1.1 upload and analysis |
| `POST /api/monitoring/baseline` | Customer admin / staff | Upload and persist a healthy monitoring baseline |
| `POST /api/monitoring/check` | Customer admin / staff | Compare a new recording against its saved baseline |
| `GET /api/assessments` | Active organisation member | Read organisation-scoped assessment history |
| `POST /api/assessments/import` | Customer admin / staff | Idempotently import previous Monitoring Workflow summaries |
| `POST /api/assessments/import-motor` | Customer admin / staff | Idempotently import previous Motor Assessment summaries |

### Organisation role matrix

| Capability | Customer admin | Staff | Viewer |
|---|:---:|:---:|:---:|
| View organisation assets and history | Yes | Yes | Yes |
| Register equipment | Yes | Yes | No |
| Record baseline and run assessments | Yes | Yes | No |
| Archive equipment | Yes | No | No |
| Import legacy device records | Yes | Yes | No |
| Manage organisation membership | Yes, within database policy | No | No |
| Manage platform-wide settings | Platform Owner only | No | No |

Every asset operation checks active membership, active organisation status and the asset's organisation. The database policies provide a second enforcement layer. A user cannot use an asset ID from another organisation to cross the tenant boundary.

## Audio and data handling

- Accepted file types: WAV, M4A, MP3, FLAC and OGG.
- Maximum upload size: 100 MB.
- The API checks extension, MIME type and file signature.
- Browser capture is only the microphone interface. Float32 WAV is uploaded over HTTPS; decoding, log-mel processing, ONNX inference, physics analysis, health fusion, persistence and history run in the hosted environment.
- Audio is stored in the private Supabase bucket `acoustiq-audio`, under `organisation-id/assessment-id/filename`.
- Storage policies validate the organisation and assessment path and active membership. Viewers can read only within their organisation; staff can write only their own assessment objects; customer admins can manage organisation objects under policy.
- Assessment rows retain processing status, engine version, timestamps, result and evidence. A failed analysis is recorded as failed; the API does not return a fabricated result.
- Equipment archiving is soft-delete metadata; assessment history is retained.
- Legacy migration copies supported summaries and baselines. It does not invent historical audio, and the original device database remains available as a local backup.

## Scientific integrity

- Motor Assessment V1.1 continues to use the frozen field-recording references and existing thresholds.
- Monitoring Workflow continues to use `stetho_ae.onnx`, the existing log-mel features, physics analysis and health-fusion rules.
- Cloud deployment changes where processing runs, not the validated DSP behavior.
- Do not retrain, recalibrate, alter thresholds, replace reference data or change the assessment interpretation as part of routine infrastructure work.
- The health endpoint exposes the active engine identifiers and frozen reference values for operational verification.

## Hardware-independent validation

From the repository root:

```bash
python -m pip install -r cloud_backend/requirements.txt
python -m compileall -q cloud_backend tools ml/stetho
SUPABASE_URL=https://example.supabase.co SUPABASE_PUBLISHABLE_KEY=ci-placeholder PYTHONPATH=. python -m unittest cloud_backend.test_security -v
```

Frontend checks:

```bash
cd web
npm ci
npm test
npm run build
```

GitHub Actions runs these checks for pull requests to `main` and pushes to `main`. These checks do not require real equipment or microphone recordings.

## Deferred field validation

The following are intentionally not marked complete until actual equipment is available:

1. Record a real machine's healthy baseline through the production application.
2. Run a subsequent real-machine assessment and verify its cloud history record and evidence.
3. Validate repeatability with consistent microphone placement and operating conditions.
4. Compare results against physical inspection and maintenance findings.

The public benchmark and simulated-rig results are not substitutes for this field validation. Stetho/ACOUSTIQ AI is an engineering screening aid, not a certified condition-monitoring instrument.
