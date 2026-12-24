import { useState } from 'react'
import { supabase } from '../admin/supabase.js'
import { translate } from '../i18n.js'
import { archiveAssessment, deleteAssessment, restoreAssessment } from '../cloudApi.js'
import { bandColor } from './HealthDial.jsx'

const NAMES = { healthy: 'Healthy', imbalance: 'Imbalance', misalignment: 'Misalignment', looseness: 'Looseness',
  bearing: 'Bearing wear', airflow: 'Airflow blocked', anomaly: 'Anomaly' }

/** Cloud assessment history with detail, archive, restore and delete actions. */
export default function History({ checks, canManage = false, onRefresh }) {
  const [downloading, setDownloading] = useState(null)
  const [busyId, setBusyId] = useState(null)
  const [selectedId, setSelectedId] = useState(null)
  const [showArchived, setShowArchived] = useState(false)
  const [error, setError] = useState('')

  async function downloadAudio(check) {
    if (!check.id || downloading) return
    setDownloading(check.id)
    setError('')
    try {
      const { data: row, error: rowError } = await supabase
        .from('assessments')
        .select('audio_storage_path,audio_file_name')
        .eq('id', check.id)
        .single()
      if (rowError) throw rowError
      if (!row?.audio_storage_path) throw new Error('The original audio is no longer available.')
      const { data, error: storageError } = await supabase.storage
        .from('acoustiq-audio')
        .createSignedUrl(row.audio_storage_path, 60, { download: row.audio_file_name || true })
      if (storageError) throw storageError
      window.location.assign(data.signedUrl)
    } catch (cause) {
      setError(cause.message || 'Audio download could not be prepared.')
    } finally {
      setDownloading(null)
    }
  }

  async function manage(check, action) {
    if (!canManage || !check.id || busyId) return
    if (action === 'delete') {
      const confirmed = window.confirm(
        'Permanently delete this assessment and its stored audio recording? This cannot be undone.'
      )
      if (!confirmed) return
    } else if (action === 'archive') {
      const confirmed = window.confirm('Archive this assessment? It will be hidden from the normal history but can be restored later.')
      if (!confirmed) return
    }
    setBusyId(check.id)
    setError('')
    try {
      if (action === 'archive') await archiveAssessment(check.id)
      else if (action === 'restore') await restoreAssessment(check.id)
      else await deleteAssessment(check.id)
      if (selectedId === check.id) setSelectedId(null)
      await onRefresh?.(showArchived)
    } catch (cause) {
      setError(cause.message || 'The assessment could not be updated.')
    } finally {
      setBusyId(null)
    }
  }

  const monitoringChecks = checks
    .filter((item) => item.kind === 'check' && Number.isFinite(Number(item.health)))
    .sort((a, b) => a.ts - b.ts)
  const entries = [...checks].sort((a, b) => b.ts - a.ts).slice(0, 100)
  const W = 340, H = 150, P = { l: 28, r: 10, t: 10, b: 22 }
  const t0 = monitoringChecks[0]?.ts ?? 0
  const t1 = monitoringChecks.at(-1)?.ts ?? t0
  const x = (t, i) => P.l + (W - P.l - P.r) * (monitoringChecks.length === 1 ? 0.5 : t1 === t0 ? i / (monitoringChecks.length - 1) : (t - t0) / (t1 - t0))
  const y = (h) => P.t + (H - P.t - P.b) * (1 - h / 100)
  const pts = monitoringChecks.map((c, i) => [x(c.ts, i), y(c.health)])
  const scoreSequence = monitoringChecks.map((c) => Math.round(c.health))

  return (
    <div>
      <div className="history-toolbar">
        <h4>Recording and assessment history</h4>
        {canManage && (
          <button
            type="button"
            className="btn small"
            onClick={() => {
              const next = !showArchived
              setShowArchived(next)
              onRefresh?.(next)
            }}
          >
            {showArchived ? 'Hide archived' : 'Show archived'}
          </button>
        )}
      </div>

      {monitoringChecks.length > 1 && (
        <p className="trend">
          Health scores (oldest to newest): <b>{scoreSequence.join(' → ')}</b> across {monitoringChecks.length} checks.
        </p>
      )}

      {monitoringChecks.length > 0 && (
        <svg viewBox={`0 0 ${W} ${H}`} className="history">
          <rect x={P.l} y={y(100)} width={W - P.l - P.r} height={y(80) - y(100)} fill="rgba(25,227,196,.06)" />
          <rect x={P.l} y={y(80)} width={W - P.l - P.r} height={y(50) - y(80)} fill="rgba(255,176,32,.05)" />
          <rect x={P.l} y={y(50)} width={W - P.l - P.r} height={y(0) - y(50)} fill="rgba(255,77,95,.05)" />
          {[0, 50, 80, 100].map((v) => (
            <text key={v} x={P.l - 6} y={y(v) + 3} className="axis" textAnchor="end">{v}</text>
          ))}
          <polyline points={pts.map((p) => p.join(',')).join(' ')} className="history-line" />
          {monitoringChecks.map((c, i) => (
            <circle key={c.id ?? i} cx={pts[i][0]} cy={pts[i][1]} r="4.5" fill={bandColor(c.health)} />
          ))}
        </svg>
      )}

      {!entries.length && (
        <p className="muted">{showArchived ? 'No archived or active assessments found.' : translate('No checks yet. Run one and it will show up here.')}</p>
      )}

      <ul className="checks">
        {entries.map((c) => {
          const isBaseline = c.kind === 'baseline'
          const isArchived = Boolean(c.archivedAt)
          const label = isBaseline ? 'Baseline recording' : (NAMES[c.label] ?? c.label ?? 'Monitoring check')
          return (
            <li key={c.id ?? c.ts} className={isArchived ? 'assessment-archived' : ''}>
              <span className="dot" style={{ background: isBaseline ? 'var(--accent, #19e3c4)' : bandColor(c.health) }} />
              <span>{label}{isArchived ? ' · Archived' : ''}</span>
              <span className="mono">{isBaseline ? 'Baseline' : (Number.isFinite(Number(c.health)) ? Math.round(c.health) : '—')}</span>
              <span className="muted">{new Date(c.ts).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</span>
              <div className="history-actions">
                <button type="button" className="btn small" onClick={() => setSelectedId(selectedId === c.id ? null : c.id)}>
                  {selectedId === c.id ? 'Close' : 'View'}
                </button>
                {c.audioAvailable && (
                  <button type="button" className="btn small" onClick={() => downloadAudio(c)} disabled={Boolean(downloading)}>
                    {downloading === c.id ? 'Preparing…' : 'Audio'}
                  </button>
                )}
                {canManage && !isArchived && (
                  <button type="button" className="btn small" onClick={() => manage(c, 'archive')} disabled={Boolean(busyId)}>
                    {busyId === c.id ? 'Working…' : 'Archive'}
                  </button>
                )}
                {canManage && isArchived && (
                  <button type="button" className="btn small" onClick={() => manage(c, 'restore')} disabled={Boolean(busyId)}>
                    {busyId === c.id ? 'Working…' : 'Restore'}
                  </button>
                )}
                {canManage && (
                  <button type="button" className="btn small" onClick={() => manage(c, 'delete')} disabled={Boolean(busyId)}>
                    Delete
                  </button>
                )}
              </div>
              {selectedId === c.id && (
                <div className="assessment-detail">
                  <p><b>Assessment:</b> {label}</p>
                  <p><b>Date:</b> {new Date(c.ts).toLocaleString()}</p>
                  <p><b>Score:</b> {isBaseline ? 'Baseline reference' : (Number.isFinite(Number(c.health)) ? `${Math.round(c.health)} / 100` : 'Not available')}</p>
                  <p><b>Confidence:</b> {Number.isFinite(Number(c.confidence)) ? `${Math.round(c.confidence * 100)}%` : 'Not provided'}</p>
                  <p><b>Recording:</b> {c.audioFileName || (c.audioAvailable ? 'Available in secure storage' : 'No recording attached')}</p>
                  {c.evidence && <details><summary>Evidence details</summary><pre>{JSON.stringify(c.evidence, null, 2)}</pre></details>}
                  {c.result && <details><summary>Full technical result</summary><pre>{JSON.stringify(c.result, null, 2)}</pre></details>}
                </div>
              )}
            </li>
          )
        })}
      </ul>
      {error && <p className="muted small" role="alert">{error}</p>}
    </div>
  )
}
