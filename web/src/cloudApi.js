import { supabase } from './admin/supabase.js'

const API_BASE = (import.meta.env.VITE_ACOUSTIQ_API_URL || 'https://acoustiq-ai-api.onrender.com').replace(/\/$/, '')

async function request(path, options = {}) {
  const { data: { session } } = await supabase.auth.getSession()
  if (!session?.access_token) throw new Error('Your session has expired. Sign in again.')
  const headers = new Headers(options.headers || {})
  headers.set('Authorization', `Bearer ${session.access_token}`)
  const response = await fetch(`${API_BASE}${path}`, { ...options, headers })
  const payload = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(typeof payload.detail === 'string' ? payload.detail : `Cloud service error (${response.status}).`)
  return payload
}

export function encodeFloatWav(samples, sampleRate = 16000) {
  const audio = samples instanceof Float32Array ? samples : new Float32Array(samples)
  const buffer = new ArrayBuffer(44 + audio.length * 4)
  const view = new DataView(buffer)
  const write = (offset, value) => { for (let i = 0; i < value.length; i++) view.setUint8(offset + i, value.charCodeAt(i)) }
  write(0, 'RIFF'); view.setUint32(4, 36 + audio.length * 4, true); write(8, 'WAVE')
  write(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 3, true)
  view.setUint16(22, 1, true); view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * 4, true); view.setUint16(32, 4, true); view.setUint16(34, 32, true)
  write(36, 'data'); view.setUint32(40, audio.length * 4, true)
  for (let i = 0; i < audio.length; i++) view.setFloat32(44 + i * 4, audio[i], true)
  return new Blob([buffer], { type: 'audio/wav' })
}

function toCheck(row) {
  const result = row.result || {}, fused = result.fused || {}
  return { id: row.id, ts: new Date(row.assessed_at || row.created_at).getTime(),
    health: Number(fused.health ?? result.health ?? 0), label: fused.label || result.label || 'anomaly',
    confidence: Number(fused.confidence ?? result.confidence ?? 0), result,
    evidence: row.evidence || {}, processing_status: row.processing_status,
    audioAvailable: Boolean(row.audio_available), audioFileName: row.audio_file_name || null }
}

export const cloudApi = {
  organizations: async () => (await request('/api/organizations')).items || [],
  assets: async () => (await request('/api/assets')).items || [],
  history: async (assetId) => {
    const query = assetId ? `?asset_id=${encodeURIComponent(assetId)}&limit=100` : '?limit=100'
    return ((await request(`/api/assessments${query}`)).items || []).map(toCheck)
      .filter((item) => item.result?.workflow !== 'monitoring' || item.result?.kind === 'check')
      .sort((a, b) => a.ts - b.ts)
  },
  createAsset: async (organizationId, name) => (await request('/api/assets', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ organization_id: organizationId, name, asset_type: 'motor' }),
  })).item,
  archiveAsset: async (assetId) => request(`/api/assets/${assetId}`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ archived: true }),
  }),
  baseline: async (assetId, samples) => {
    const body = new FormData(); body.append('asset_id', assetId); body.append('file', encodeFloatWav(samples), 'baseline.wav')
    return request('/api/monitoring/baseline', { method: 'POST', body })
  },
  check: async (assetId, samples) => {
    const body = new FormData(); body.append('asset_id', assetId); body.append('file', encodeFloatWav(samples), 'assessment.wav')
    return request('/api/monitoring/check', { method: 'POST', body })
  },
}

export const listOrganizations = async () => ({ items: await cloudApi.organizations() })
export const listAssets = async () => ({ items: await cloudApi.assets() })
export const listAssessments = async (assetId, limit = 100, includeArchived = false) => {
  const params = new URLSearchParams({ limit: String(limit), include_archived: String(includeArchived) })
  if (assetId) params.set('asset_id', assetId)
  return request(`/api/assessments?${params.toString()}`)
}
export const archiveAssessment = async (assessmentId) => request(`/api/assessments/${assessmentId}/archive`, { method: 'POST' })
export const restoreAssessment = async (assessmentId) => request(`/api/assessments/${assessmentId}/restore`, { method: 'POST' })
export const deleteAssessment = async (assessmentId) => request(`/api/assessments/${assessmentId}/delete`, { method: 'POST' })
export const createAsset = async (payload) => {
  const response = await request('/api/assets', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  return response
}
export const updateAsset = async (assetId, values) => request(`/api/assets/${assetId}`, {
  method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(values),
})
export const createMonitoringBaseline = async (assetId, file) => {
  const body = new FormData(); body.append('asset_id', assetId); body.append('file', file)
  return request('/api/monitoring/baseline', { method: 'POST', body })
}
export const createMonitoringCheck = async (assetId, file) => {
  const body = new FormData(); body.append('asset_id', assetId); body.append('file', file)
  return request('/api/monitoring/check', { method: 'POST', body })
}
export const importLegacyMonitoringAssessment = async (payload) => request('/api/assessments/import', {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
})
