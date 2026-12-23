import { supabase } from './admin/supabase.js'

const API_BASE = (import.meta.env.VITE_ACOUSTIQ_API_URL || 'https://acoustiq-ai-api.onrender.com').replace(/\/$/, '')

async function request(path, options = {}) {
  const { data, error } = await supabase.auth.getSession()
  if (error) throw error
  const token = data.session?.access_token
  if (!token) throw new Error('Sign in through /admin before using the cloud monitoring workspace.')

  const headers = new Headers(options.headers || {})
  headers.set('Authorization', `Bearer ${token}`)
  if (options.body && !(options.body instanceof FormData)) headers.set('Content-Type', 'application/json')

  const response = await fetch(`${API_BASE}${path}`, { ...options, headers })
  const payload = await response.json().catch(() => ({}))
  if (!response.ok) {
    const detail = Array.isArray(payload.detail)
      ? payload.detail.map((item) => item.msg).join('; ')
      : payload.detail || payload.error
    throw new Error(detail || `Cloud request failed (${response.status}).`)
  }
  return payload
}

export const listOrganizations = () => request('/api/organizations')
export const listAssets = () => request('/api/assets')
export const createAsset = (asset) => request('/api/assets', { method: 'POST', body: JSON.stringify(asset) })
export const updateAsset = (id, changes) => request(`/api/assets/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(changes) })
export const listAssessments = (assetId, limit = 100) => {
  const params = new URLSearchParams({ limit: String(limit) })
  if (assetId) params.set('asset_id', assetId)
  return request(`/api/assessments?${params.toString()}`)
}
function upload(path, assetId, file) {
  const body = new FormData()
  body.append('asset_id', assetId)
  body.append('file', file)
  return request(path, { method: 'POST', body })
}
export const createMotorAssessment = (assetId, file) => upload('/api/assessments', assetId, file)
export const createMonitoringBaseline = (assetId, file) => upload('/api/monitoring/baseline', assetId, file)
export const createMonitoringCheck = (assetId, file) => upload('/api/monitoring/check', assetId, file)
export const importLegacyMonitoringAssessment = (record) => request('/api/assessments/import', {
  method: 'POST',
  body: JSON.stringify(record),
})
export const importLegacyMotorAssessment = (record) => request('/api/assessments/import-motor', {
  method: 'POST',
  body: JSON.stringify(record),
})
