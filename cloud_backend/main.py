from __future__ import annotations
import asyncio, io, os, re, tempfile
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import quote
from uuid import UUID
import httpx
from fastapi import Depends, FastAPI, File, Form, Header, HTTPException, Query, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field
from starlette.concurrency import run_in_threadpool
from starlette.datastructures import UploadFile as StarletteUploadFile

SUPABASE_URL = os.environ.get("SUPABASE_URL", "").rstrip("/")
SUPABASE_PUBLISHABLE_KEY = os.environ.get("SUPABASE_PUBLISHABLE_KEY", "")
MAX_UPLOAD_BYTES = 100 * 1024 * 1024
ALLOWED_EXTENSIONS = {".wav", ".m4a", ".mp3", ".flac", ".ogg"}
READ_ROLES = {"customer_admin", "staff", "viewer"}
WRITE_ROLES = {"customer_admin", "staff"}
ENGINE_VERSION = "motor-assessment-v1.1-cloud"

class AssetCreate(BaseModel):
    organization_id: UUID
    name: str = Field(min_length=1, max_length=120)
    asset_type: str = "motor"
    site_name: str | None = None
    location_description: str | None = None
    metadata: dict = Field(default_factory=dict)


class AssetUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    asset_type: str | None = None
    site_name: str | None = None
    location_description: str | None = None
    metadata: dict | None = None
    archived: bool | None = None

class LegacyMonitoringImport(BaseModel):
    asset_id: UUID
    legacy_id: str = Field(min_length=1, max_length=200)
    assessed_at: datetime | None = None
    result: dict
    evidence: dict = Field(default_factory=dict)

class LegacyMotorAssessmentImport(BaseModel):
    asset_id: UUID
    legacy_id: str = Field(min_length=1, max_length=200)
    assessed_at: datetime | None = None
    result: dict
    evidence: dict = Field(default_factory=dict)

if not SUPABASE_URL or not SUPABASE_PUBLISHABLE_KEY:
    raise RuntimeError("SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY must be configured.")

# Reuse the validated DSP implementation and its tracked frozen reference files unchanged.
from tools import prototype_api as engine  # noqa: E402
from cloud_backend import monitoring  # noqa: E402

app = FastAPI(title="ACOUSTIQ AI Cloud API", version="1.0.0")
origins = [x.strip() for x in os.getenv("ALLOWED_ORIGINS", "https://acoustiq-ai.vercel.app,http://localhost:5173,http://127.0.0.1:5173").split(",") if x.strip()]
app.add_middleware(CORSMiddleware, allow_origins=origins,
    allow_origin_regex=r"https://acoustiq-[a-z0-9-]+-hagios633\.vercel\.app",
    allow_credentials=True, allow_methods=["GET", "POST", "PATCH", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type", "apikey"])

async def sb_request(method: str, path: str, token: str, **kwargs):
    headers = {"apikey": SUPABASE_PUBLISHABLE_KEY, "Authorization": f"Bearer {token}"}
    headers.update(kwargs.pop("headers", {}))
    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(90.0, connect=15.0)) as client:
            response = await client.request(method, f"{SUPABASE_URL}{path}", headers=headers, **kwargs)
    except httpx.TimeoutException as exc:
        raise HTTPException(status_code=504, detail="The secure data service timed out.") from exc
    except httpx.HTTPError as exc:
        raise HTTPException(status_code=503, detail="The secure data service is unavailable.") from exc
    if response.status_code >= 400:
        status = response.status_code
        mapped = status if status in (400, 401, 403, 404, 409, 413) else (503 if status == 429 or status >= 500 else 502)
        raise HTTPException(status_code=mapped, detail="The secure data service rejected the request.")
    if response.status_code == 204 or not response.content:
        return None
    return response.json()

async def current_user(authorization: str | None = Header(default=None)):
    if not authorization or not authorization.lower().startswith("bearer "):
        raise HTTPException(status_code=401, detail="Sign in to continue.")
    token = authorization.split(" ", 1)[1].strip()
    if not token: raise HTTPException(status_code=401, detail="Sign in to continue.")
    try:
        user = await sb_request("GET", "/auth/v1/user", token)
    except HTTPException as exc:
        if exc.status_code in (401, 403):
            raise HTTPException(status_code=401, detail="Your session is invalid. Sign in again.") from exc
        raise
    if not isinstance(user, dict) or not user.get("id"):
        raise HTTPException(status_code=401, detail="Your session is invalid. Sign in again.")
    return {"id": user["id"], "token": token}

async def active_memberships(user):
    rows = await sb_request("GET", "/rest/v1/organization_memberships", user["token"], params={
        "select": "organization_id,role,status", "user_id": f"eq.{user['id']}", "status": "eq.active"})
    return [r for r in (rows or []) if r.get("organization_id") and r.get("role") in READ_ROLES]

async def require_asset_access(user, asset_id: str, *, write: bool = False):
    for membership in await active_memberships(user):
        if membership.get('role') not in (WRITE_ROLES if write else READ_ROLES): continue
        org_id = membership['organization_id']
        orgs = await sb_request('GET', '/rest/v1/organizations', user['token'], params={'select':'id,status','id':f'eq.{org_id}','status':'eq.active','limit':'1'})
        if not orgs: continue
        assets = await sb_request('GET', '/rest/v1/assets', user['token'], params={'select':'id,organization_id,name,asset_type,site_name,location_description,metadata,created_at','id':f'eq.{asset_id}','organization_id':f'eq.{org_id}','limit':'1'})
        if assets and not (assets[0].get('metadata') or {}).get('archived'): return org_id, assets[0]
    if write: raise HTTPException(status_code=403, detail='An active customer administrator or staff membership is required to submit an assessment.')
    raise HTTPException(status_code=403, detail='No access to this active equipment asset.')

def utc_now():
    return datetime.now(timezone.utc).isoformat()

def safe_filename(value: str) -> str:
    return re.sub(r'[^A-Za-z0-9._-]+', '_', Path(value or 'recording').name).strip('._')[:120] or 'recording.wav'


def validate_audio(content: bytes, filename: str, content_type: str | None) -> str:
    suffix = Path(filename).suffix.lower()
    if suffix not in ALLOWED_EXTENSIONS:
        raise HTTPException(status_code=415, detail="Supported formats: WAV, M4A, MP3, FLAC and OGG.")
    allowed_mimes = {
        ".wav": {"audio/wav", "audio/x-wav", "audio/wave", "application/octet-stream"},
        ".m4a": {"audio/mp4", "audio/x-m4a", "video/mp4", "application/octet-stream"},
        ".mp3": {"audio/mpeg", "audio/mp3", "application/octet-stream"},
        ".flac": {"audio/flac", "audio/x-flac", "application/octet-stream"},
        ".ogg": {"audio/ogg", "application/ogg", "application/octet-stream"},
    }
    mime = (content_type or "application/octet-stream").split(";", 1)[0].strip().lower()
    if mime not in allowed_mimes[suffix]:
        raise HTTPException(status_code=415, detail="The media type does not match the file extension.")
    valid = {
        ".wav": content.startswith((b"RIFF", b"RF64")) and content[8:12] == b"WAVE",
        ".m4a": len(content) >= 12 and content[4:8] == b"ftyp",
        ".mp3": content.startswith(b"ID3") or (len(content) >= 2 and content[0] == 255 and content[1] & 224 == 224),
        ".flac": content.startswith(b"fLaC"),
        ".ogg": content.startswith(b"OggS"),
    }[suffix]
    if not valid:
        raise HTTPException(status_code=415, detail="The uploaded file is not valid audio for its extension.")
    return mime

@app.get('/api/health')
async def health():
    try:
        monitoring._model()
    except Exception as exc:
        raise HTTPException(503, 'The cloud monitoring model is not ready.') from exc
    return {'status':'ready','service':'ACOUSTIQ AI Cloud API','engine':ENGINE_VERSION,
        'motor_signature_baseline':'frozen V1.1','temporal_threshold':engine.TEMPORAL_THRESHOLD,
        'healthy_signature_reference':engine.MAX_HEALTHY_SCORE,
        'healthy_temporal_reference':engine.MAX_HEALTHY_OCCUPANCY,
        'monitoring_engine':'onnx-v1-cloud','monitoring_model':'stetho_ae.onnx',
        'monitoring_model_ready':True}

@app.post('/api/assessments')
async def create_assessment(asset_id: UUID = Form(...), file: UploadFile = File(...), user=Depends(current_user)):
    asset_id = str(asset_id)
    filename = safe_filename(file.filename or 'recording.wav')
    if Path(filename).suffix.lower() not in ALLOWED_EXTENSIONS:
        raise HTTPException(status_code=400, detail='Supported formats: WAV, M4A, MP3, FLAC and OGG.')
    content = await file.read(MAX_UPLOAD_BYTES + 1)
    if not content: raise HTTPException(status_code=400, detail='The uploaded recording is empty.')
    if len(content) > MAX_UPLOAD_BYTES: raise HTTPException(status_code=413, detail='Maximum recording size is 100 MB.')
    content_type = validate_audio(content, filename, file.content_type)
    org_id, asset = await require_asset_access(user, asset_id, write=True)
    created = await sb_request('POST','/rest/v1/assessments',user['token'],json={'organization_id':org_id,'asset_id':asset_id,'recorded_by':user['id'],'engine_version':ENGINE_VERSION,'result':{},'evidence':{},'processing_status':'pending'},headers={'Prefer':'return=representation'})
    if not created: raise HTTPException(status_code=502, detail='Could not create assessment record.')
    assessment_id = created[0]['id']
    storage_path = f'{org_id}/{assessment_id}/{filename}'
    encoded = '/'.join(quote(part,safe='') for part in storage_path.split('/'))
    storage_uploaded = False
    metadata_saved = False
    try:
        await sb_request('POST',f'/storage/v1/object/acoustiq-audio/{encoded}',user['token'],content=content,headers={'Content-Type':content_type,'x-upsert':'false'})
        storage_uploaded = True
        await sb_request('POST','/rest/v1/rpc/acoustiq_update_assessment',user['token'],json={'p_assessment_id':assessment_id,'p_values':{'audio_storage_path':storage_path,'audio_file_name':filename,'audio_content_type':content_type,'audio_size_bytes':len(content),'processing_status':'uploaded'}})
        metadata_saved = True
        await sb_request('POST','/rest/v1/rpc/acoustiq_update_assessment',user['token'],json={'p_assessment_id':assessment_id,'p_values':{'processing_status':'processing','processing_started_at':datetime.now(timezone.utc).isoformat(),'processing_error':None}})
        upload = StarletteUploadFile(file=io.BytesIO(content),filename=filename,headers={'content-type':content_type})
        result = await run_in_threadpool(lambda: asyncio.run(engine.analyze_upload(upload)))
        await sb_request('POST','/rest/v1/rpc/acoustiq_update_assessment',user['token'],json={'p_assessment_id':assessment_id,'p_values':{'result':result,'evidence':{'motor_signature':result.get('motor_signature',{}),'temporal_analysis':result.get('temporal_analysis',{}),'evidence_agreement':result.get('evidence_agreement')},'duration_seconds':result.get('recording_duration_seconds'),'processing_status':'completed','processing_error':None,'processing_completed_at':datetime.now(timezone.utc).isoformat()}})
        return {'assessment_id':assessment_id,'organization_id':org_id,'asset':asset,'processing_status':'completed','result':result}
    except Exception as exc:
        try: await sb_request('POST','/rest/v1/rpc/acoustiq_update_assessment',user['token'],json={'p_assessment_id':assessment_id,'p_values':{'processing_status':'failed','processing_error':'Audio processing failed.','processing_completed_at':datetime.now(timezone.utc).isoformat()}})
        except Exception: pass
        if storage_uploaded and not metadata_saved:
            try:
                await sb_request('DELETE',f'/storage/v1/object/acoustiq-audio/{encoded}',user['token'])
            except Exception:
                pass
        if isinstance(exc,HTTPException): raise exc
        raise HTTPException(status_code=422,detail='The recording could not be processed.') from exc

@app.get('/api/assessments')
async def assessment_history(
    asset_id: UUID | None = Query(default=None),
    limit: int = Query(default=50,ge=1,le=100),
    include_archived: bool = Query(default=False),
    user=Depends(current_user)
):
    memberships = await active_memberships(user)
    membership_org_ids = [m['organization_id'] for m in memberships]
    if not membership_org_ids: return {'items':[]}
    active_orgs = await sb_request('GET','/rest/v1/organizations',user['token'],params={
        'select':'id','id':f"in.({','.join(membership_org_ids)})",'status':'eq.active'})
    org_ids = [row['id'] for row in (active_orgs or [])]
    if not org_ids: return {'items':[]}
    params = {'select':'id,organization_id,asset_id,recorded_by,assessed_at,engine_version,result,evidence,audio_file_name,audio_storage_path,duration_seconds,processing_status,processing_error,archived_at,archived_by','organization_id':f"in.({','.join(org_ids)})",'order':'assessed_at.desc','limit':str(limit)}
    if not include_archived:
        params['archived_at'] = 'is.null'
    if asset_id:
        asset_id = str(asset_id)
        await require_asset_access(user,asset_id)
        params['asset_id'] = f'eq.{asset_id}'
    rows = await sb_request('GET','/rest/v1/assessments',user['token'],params=params)
    return {'items':[{'id':row['id'],'organization_id':row['organization_id'],'asset_id':row['asset_id'],'recorded_by':row['recorded_by'],'assessed_at':row['assessed_at'],'engine_version':row['engine_version'],'result':row['result'],'evidence':row['evidence'],'audio_file_name':row.get('audio_file_name'),'audio_available':bool(row.get('audio_storage_path')),'duration_seconds':row.get('duration_seconds'),'processing_status':row.get('processing_status'),'processing_error':row.get('processing_error'),'archived_at':row.get('archived_at'),'archived_by':row.get('archived_by')} for row in (rows or [])]}


async def _manage_assessment(user, assessment_id: UUID, action: str):
    rows = await sb_request('GET','/rest/v1/assessments',user['token'],params={
        'select':'id,organization_id,asset_id,audio_storage_path',
        'id':f'eq.{assessment_id}','limit':'1'
    })
    if not rows:
        raise HTTPException(404,'Assessment not found.')
    row = rows[0]
    membership, _ = await require_org_access(user,row['organization_id'])
    if membership.get('role') != 'customer_admin':
        raise HTTPException(403,'Only an organisation administrator can manage assessments.')

    if action == 'delete':
        asset_rows = await sb_request('GET','/rest/v1/assets',user['token'],params={
            'select':'id,metadata','id':f"eq.{row['asset_id']}",
            'organization_id':f"eq.{row['organization_id']}",'limit':'1'
        })
        asset_metadata = (asset_rows[0].get('metadata') or {}) if asset_rows else {}
        if asset_metadata.get('monitoring_baseline_assessment_id') == str(assessment_id):
            raise HTTPException(409,'This assessment is the active equipment baseline. Establish a replacement baseline before deleting it.')
        if row.get('audio_storage_path'):
            storage_path = row['audio_storage_path']
            encoded = '/'.join(quote(part,safe='') for part in storage_path.split('/'))
            try:
                await sb_request('DELETE',f'/storage/v1/object/acoustiq-audio/{encoded}',user['token'])
            except HTTPException as exc:
                if exc.status_code != 404:
                    raise

    await sb_request('POST','/rest/v1/rpc/acoustiq_manage_assessment',user['token'],
        json={'p_assessment_id':str(assessment_id),'p_action':action})
    return {'success':True,'assessment_id':str(assessment_id),'action':action}


@app.post('/api/assessments/{assessment_id}/archive')
async def archive_assessment(assessment_id: UUID, user=Depends(current_user)):
    return await _manage_assessment(user,assessment_id,'archive')


@app.post('/api/assessments/{assessment_id}/restore')
async def restore_assessment(assessment_id: UUID, user=Depends(current_user)):
    return await _manage_assessment(user,assessment_id,'restore')


@app.post('/api/assessments/{assessment_id}/delete')
async def delete_assessment(assessment_id: UUID, user=Depends(current_user)):
    return await _manage_assessment(user,assessment_id,'delete')

MONITORING_ENGINE_VERSION = "monitoring-v1-cloud"

async def _begin_audio_assessment(user, org_id, asset_id, filename, content_type, content):
    created = await sb_request("POST", "/rest/v1/assessments", user["token"],
        json={"organization_id":org_id,"asset_id":asset_id,"recorded_by":user["id"],
              "engine_version":MONITORING_ENGINE_VERSION,"result":{},"evidence":{},
              "processing_status":"pending"},
        headers={"Prefer":"return=representation"})
    if not created:
        raise HTTPException(502, "Could not create monitoring assessment.")
    assessment_id = created[0]["id"]
    storage_path = f"{org_id}/{assessment_id}/{filename}"
    encoded = "/".join(quote(part,safe="") for part in storage_path.split("/"))
    uploaded = False
    try:
        await sb_request("POST",f"/storage/v1/object/acoustiq-audio/{encoded}",user["token"],
            content=content,headers={"Content-Type":content_type,"x-upsert":"false"})
        uploaded = True
        await sb_request("POST","/rest/v1/rpc/acoustiq_update_assessment",user["token"],
            json={"p_assessment_id":assessment_id,"p_values":{"audio_storage_path":storage_path,
                  "audio_file_name":filename,"audio_content_type":content_type,"audio_size_bytes":len(content),
                  "processing_status":"processing","processing_started_at":utc_now(),"processing_error":None}})
    except Exception:
        await _fail_audio_assessment(user,assessment_id)
        if uploaded:
            try: await sb_request("DELETE",f"/storage/v1/object/acoustiq-audio/{encoded}",user["token"])
            except Exception: pass
        raise
    return assessment_id, storage_path

async def _finish_audio_assessment(user, assessment_id, result, evidence, duration):
    await sb_request("POST","/rest/v1/rpc/acoustiq_update_assessment",user["token"],
        json={"p_assessment_id":assessment_id,"p_values":{"result":result,"evidence":evidence,"duration_seconds":duration,
              "processing_status":"completed","processing_error":None,"processing_completed_at":utc_now()}})

async def _fail_audio_assessment(user, assessment_id):
    try:
        await sb_request("POST","/rest/v1/rpc/acoustiq_update_assessment",user["token"],
            json={"p_assessment_id":assessment_id,"p_values":{"processing_status":"failed","processing_error":"Audio processing failed.",
                  "processing_completed_at":utc_now()}})
    except Exception:
        pass

def _decode_audio_content(content, filename):
    with tempfile.NamedTemporaryFile(suffix=Path(filename).suffix) as tmp:
        tmp.write(content); tmp.flush()
        return engine.decode_uploaded_audio(tmp.name)

@app.post("/api/monitoring/baseline")
async def create_monitoring_baseline(
    asset_id: UUID = Form(...), file: UploadFile = File(...), user=Depends(current_user)
):
    asset_id = str(asset_id)
    filename = safe_filename(file.filename or "recording.wav")
    content = await file.read(MAX_UPLOAD_BYTES + 1)
    if not content: raise HTTPException(400, "The uploaded recording is empty.")
    if len(content) > MAX_UPLOAD_BYTES: raise HTTPException(413, "Maximum recording size is 100 MB.")
    content_type = validate_audio(content, filename, file.content_type)
    org_id, asset = await require_asset_access(user, asset_id, write=True)
    assessment_id = None
    try:
        assessment_id, _ = await _begin_audio_assessment(user,org_id,asset_id,filename,content_type,content)
        audio = await run_in_threadpool(_decode_audio_content,content,filename)
        baseline = await run_in_threadpool(monitoring.make_baseline,audio)
        metadata = dict(asset.get("metadata") or {})
        metadata["monitoring_baseline"] = baseline
        metadata["monitoring_baseline_assessment_id"] = assessment_id
        await sb_request("POST","/rest/v1/rpc/acoustiq_set_monitoring_baseline",user["token"],json={"p_asset_id":asset_id,"p_baseline":baseline,"p_assessment_id":assessment_id})
        stored_result = {"workflow":"monitoring","kind":"baseline","baseline_summary":{
            "ts":baseline["ts"],"ae":baseline["ae"],"measures":baseline["measures"],
            "quality":baseline["quality"]}}
        evidence = {"kind":"monitoring_baseline","rpm":baseline["measures"]["rpm"],"quality":baseline["quality"]}
        await _finish_audio_assessment(user,assessment_id,stored_result,evidence,len(audio)/engine.RATE)
        return {"assessment_id":assessment_id,"asset_id":asset_id,"processing_status":"completed","baseline":baseline}
    except Exception as exc:
        if assessment_id: await _fail_audio_assessment(user,assessment_id)
        if isinstance(exc,HTTPException): raise
        raise HTTPException(422,"The monitoring baseline could not be processed.") from exc


@app.post("/api/monitoring/check")
async def create_monitoring_check(
    asset_id: UUID = Form(...), file: UploadFile = File(...), user=Depends(current_user)
):
    asset_id = str(asset_id)
    filename = safe_filename(file.filename or "recording.wav")
    content = await file.read(MAX_UPLOAD_BYTES + 1)
    if not content: raise HTTPException(400,"The uploaded recording is empty.")
    if len(content) > MAX_UPLOAD_BYTES: raise HTTPException(413,"Maximum recording size is 100 MB.")
    content_type = validate_audio(content,filename,file.content_type)
    org_id, asset = await require_asset_access(user,asset_id,write=True)
    baseline = (asset.get("metadata") or {}).get("monitoring_baseline")
    if not baseline: raise HTTPException(409,"Establish a healthy monitoring baseline for this asset first.")
    assessment_id = None
    try:
        assessment_id, _ = await _begin_audio_assessment(user,org_id,asset_id,filename,content_type,content)
        audio = await run_in_threadpool(_decode_audio_content,content,filename)
        result = await run_in_threadpool(monitoring.run_check,audio,baseline,asset["name"])
        result["workflow"] = "monitoring"
        result["kind"] = "check"
        await _finish_audio_assessment(user,assessment_id,result,result["evidence"],len(audio)/engine.RATE)
        return {"assessment_id":assessment_id,"asset_id":asset_id,"processing_status":"completed","result":result}
    except Exception as exc:
        if assessment_id: await _fail_audio_assessment(user,assessment_id)
        if isinstance(exc,HTTPException): raise
        raise HTTPException(422,"The monitoring assessment could not be processed.") from exc

async def require_org_access(user, org_id: str, *, write=False):
    roles = WRITE_ROLES if write else READ_ROLES
    membership = next((m for m in await active_memberships(user)
                       if m["organization_id"] == org_id and m["role"] in roles), None)
    if not membership:
        raise HTTPException(403,"No access to this organisation.")
    rows = await sb_request("GET","/rest/v1/organizations",user["token"],
        params={"select":"id,name,status","id":f"eq.{org_id}","status":"eq.active","limit":"1"})
    if not rows:
        raise HTTPException(403,"This organisation is not active.")
    return membership, rows[0]


@app.get("/api/organizations")
async def list_organizations(user=Depends(current_user)):
    memberships = await active_memberships(user)
    ids = [m["organization_id"] for m in memberships]
    if not ids: return {"items":[]}
    rows = await sb_request("GET","/rest/v1/organizations",user["token"],
        params={"select":"id,name,status","id":f"in.({','.join(ids)})","status":"eq.active"})
    roles = {m["organization_id"]:m["role"] for m in memberships}
    return {"items":[{**row,"role":roles[row["id"]]} for row in (rows or [])]}


@app.get("/api/assets")
async def list_assets(user=Depends(current_user)):
    memberships = await active_memberships(user)
    ids = [m["organization_id"] for m in memberships]
    if not ids: return {"items":[]}
    orgs = await sb_request("GET","/rest/v1/organizations",user["token"],
        params={"select":"id","id":f"in.({','.join(ids)})","status":"eq.active"})
    active_ids = [o["id"] for o in (orgs or [])]
    if not active_ids: return {"items":[]}
    rows = await sb_request("GET","/rest/v1/assets",user["token"],
        params={"select":"id,organization_id,name,asset_type,site_name,location_description,metadata,created_at,updated_at",
                "organization_id":f"in.({','.join(active_ids)})","order":"created_at.asc"})
    items = [r for r in (rows or []) if not (r.get("metadata") or {}).get("archived")]
    return {"items":items}


@app.post("/api/assets")
async def create_asset(payload: AssetCreate, user=Depends(current_user)):
    org_id = str(payload.organization_id)
    name = payload.name.strip()
    if not name: raise HTTPException(422,"Asset name cannot be blank.")
    await require_org_access(user,org_id,write=True)
    created = await sb_request("POST","/rest/v1/assets",user["token"],
        json={"organization_id":org_id,"name":name,"asset_type":payload.asset_type,
              "site_name":payload.site_name,"location_description":payload.location_description,
              "metadata":payload.metadata,"created_by":user["id"]},
        headers={"Prefer":"return=representation"})
    if not created: raise HTTPException(502,"Could not create the equipment asset.")
    return {"item":created[0]}


@app.patch("/api/assets/{asset_id}")
async def update_asset(asset_id: UUID, payload: AssetUpdate, user=Depends(current_user)):
    asset_id = str(asset_id)
    org_id, asset = await require_asset_access(user,asset_id,write=True)
    membership, _ = await require_org_access(user, org_id, write=False)
    if membership.get("role") != "customer_admin":
        raise HTTPException(403, "Only an organisation administrator can update or archive equipment.")
    values = payload.model_dump(exclude_unset=True)
    metadata_patch = values.get("metadata")
    if metadata_patch is not None and any(
        key in metadata_patch for key in ("monitoring_baseline", "monitoring_baseline_assessment_id")
    ):
        raise HTTPException(422, "Monitoring baselines can only be changed through the baseline recording workflow.")
    if "name" in values:
        if values["name"] is None or not values["name"].strip():
            raise HTTPException(422,"Asset name cannot be blank.")
        values["name"] = values["name"].strip()
    archived = values.pop("archived",None)
    metadata = values.pop("metadata",None)
    merged = dict(asset.get("metadata") or {})
    if metadata is not None: merged.update(metadata)
    if archived is not None:
        merged["archived"] = archived
        merged["archived_at"] = utc_now() if archived else None
    if metadata is not None or archived is not None: values["metadata"] = merged
    if not values: return {"item":asset}
    await sb_request("PATCH",f"/rest/v1/assets?id=eq.{asset_id}",user["token"],json=values)
    return {"item":{**asset,**values}}

@app.post("/api/assessments/import")
async def import_legacy_monitoring_assessment(payload: LegacyMonitoringImport, user=Depends(current_user)):
    asset_id = str(payload.asset_id)
    org_id, _ = await require_asset_access(user,asset_id,write=True)
    result = dict(payload.result)
    if result.get("workflow") != "monitoring" or result.get("kind") != "check":
        raise HTTPException(422,"Only legacy Monitoring Workflow checks can be imported.")
    legacy_id = payload.legacy_id.strip()
    existing = await sb_request("GET","/rest/v1/assessments",user["token"],
        params={"select":"id","asset_id":f"eq.{asset_id}",
                "engine_version":"eq.monitoring-v1-local-migrated",
                "result->>legacy_id":f"eq.{legacy_id}","limit":"1"})
    if existing: return {"assessment_id":existing[0]["id"],"processing_status":"completed","duplicate":True}
    result["legacy_id"] = legacy_id
    result["migrated_from_device"] = True
    body = {"organization_id":org_id,"asset_id":asset_id,"recorded_by":user["id"],
        "engine_version":"monitoring-v1-local-migrated","result":result,
        "evidence":payload.evidence,"processing_status":"completed",
        "processing_completed_at":utc_now()}
    if payload.assessed_at: body["assessed_at"] = payload.assessed_at.isoformat()
    created = await sb_request("POST","/rest/v1/assessments",user["token"],
        json=body,headers={"Prefer":"return=representation"})
    if not created: raise HTTPException(502,"Could not import the legacy monitoring record.")
    return {"assessment_id":created[0]["id"],"processing_status":"completed","duplicate":False}

@app.post("/api/assessments/import-motor")
async def import_legacy_motor_assessment(payload: LegacyMotorAssessmentImport, user=Depends(current_user)):
    asset_id = str(payload.asset_id)
    org_id, _ = await require_asset_access(user,asset_id,write=True)
    result = dict(payload.result)
    if not isinstance(result.get("motor_signature"),dict) or not isinstance(result.get("temporal_analysis"),dict):
        raise HTTPException(422,"The legacy motor assessment payload is incomplete.")
    legacy_id = payload.legacy_id.strip()
    existing = await sb_request("GET","/rest/v1/assessments",user["token"],
        params={"select":"id","asset_id":f"eq.{asset_id}",
                "engine_version":"eq.motor-assessment-v1.1-local-migrated",
                "result->>legacy_id":f"eq.{legacy_id}","limit":"1"})
    if existing: return {"assessment_id":existing[0]["id"],"processing_status":"completed","duplicate":True}
    result["legacy_id"] = legacy_id
    result["migrated_from_device"] = True
    body = {"organization_id":org_id,"asset_id":asset_id,"recorded_by":user["id"],
        "engine_version":"motor-assessment-v1.1-local-migrated","result":result,
        "evidence":payload.evidence,"processing_status":"completed",
        "processing_completed_at":utc_now()}
    if payload.assessed_at: body["assessed_at"] = payload.assessed_at.isoformat()
    created = await sb_request("POST","/rest/v1/assessments",user["token"],
        json=body,headers={"Prefer":"return=representation"})
    if not created: raise HTTPException(502,"Could not import the legacy motor assessment.")
    return {"assessment_id":created[0]["id"],"processing_status":"completed","duplicate":False}
