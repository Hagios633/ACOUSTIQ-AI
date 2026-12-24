import { useState } from 'react'
import { supabase } from '../admin/supabase.js'
import { translate } from '../i18n.js'
import { archiveAssessment, deleteAssessment, restoreAssessment } from '../cloudApi.js'
import { bandColor } from './HealthDial.jsx'
import { buildEvidence, templateReport } from '../dsp/report.js'

const NAMES = { healthy: 'No unusual change', imbalance: 'Fan imbalance', misalignment: 'Parts out of line', looseness: 'Loose parts',
  bearing: 'Possible bearing wear', airflow: 'Restricted airflow', anomaly: 'Unusual sound pattern' }

function plainAssessmentSummary(result, isBaseline) {
  if (result?.rules?.length && result?.fused && result?.measures) {
    try {
      const evidence = buildEvidence(result, result.evidence?.machine || 'This equipment')
      return templateReport(evidence).text
    } catch {
      // Older records may not contain every field required to rebuild a report.
    }
  }
  return result?.report?.text || (isBaseline
    ? 'This recording has been saved as the normal sound reference for this equipment.'
    : 'The recording was assessed and saved. A written explanation is not available for this older record.')
}

function ActionIcon({ name }) {
  const paths = {
    view: <><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z" /><circle cx="12" cy="12" r="3" /></>,
    audio: <><path d="M12 3v12" /><path d="m7 10 5 5 5-5" /><path d="M5 21h14" /></>,
    archive: <><path d="M3 4h18v4H3z" /><path d="M5 8v12h14V8" /><path d="M10 12h4" /></>,
    restore: <><path d="M3 12a9 9 0 1 0 3-6.7L3 8" /><path d="M3 3v5h5" /><path d="M12 7v5l3 2" /></>,
    delete: <><path d="M3 6h18" /><path d="M8 6V4h8v2" /><path d="m19 6-1 14H6L5 6" /><path d="M10 11v5M14 11v5" /></>
  }
  return <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">{paths[name]}</svg>
}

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
  const baselineEntries = entries.filter((item) => item.kind === 'baseline')
  const monitoringEntries = entries.filter((item) => item.kind !== 'baseline')
  const latestBaseline = baselineEntries[0]
  const W = 340, H = 150, P = { l: 28, r: 10, t: 10, b: 22 }
  const t0 = monitoringChecks[0]?.ts ?? 0
  const t1 = monitoringChecks.at(-1)?.ts ?? t0
  const x = (t, i) => P.l + (W - P.l - P.r) * (monitoringChecks.length === 1 ? 0.5 : t1 === t0 ? i / (monitoringChecks.length - 1) : (t - t0) / (t1 - t0))
  const y = (h) => P.t + (H - P.t - P.b) * (1 - h / 100)
  const pts = monitoringChecks.map((c, i) => [x(c.ts, i), y(c.health)])
  const scoreSequence = monitoringChecks.map((c) => Math.round(c.health))

  function renderEntry(c) {
    const isBaseline = c.kind === 'baseline'
    const isArchived = Boolean(c.archivedAt)
    const label = isBaseline ? 'Normal sound recording' : (NAMES[c.label] ?? 'Other assessment')
    return (
      <li key={c.id ?? c.ts} className={isArchived ? 'assessment-archived' : ''}>
        <span className="dot" style={{ background: isBaseline ? 'var(--accent, #19e3c4)' : bandColor(c.health) }} />
        <span>{label}{isArchived ? ' · Archived' : ''}</span>
        <span className="mono">{isBaseline ? 'Normal sound' : (Number.isFinite(Number(c.health)) ? Math.round(c.health) : '—')}</span>
        <span className="muted">{new Date(c.ts).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</span>
        <div className="history-actions">
          <button type="button" className="history-icon-button" title={selectedId === c.id ? 'Close details' : 'View details'} aria-label={selectedId === c.id ? 'Close details' : 'View details'} onClick={() => setSelectedId(selectedId === c.id ? null : c.id)}>
            <ActionIcon name="view" />
          </button>
          {c.audioAvailable && (
            <button type="button" className="history-icon-button" title="Download audio" aria-label="Download audio" onClick={() => downloadAudio(c)} disabled={Boolean(downloading)}>
              <ActionIcon name="audio" />
            </button>
          )}
          {canManage && !isArchived && (
            <button type="button" className="history-icon-button" title="Archive assessment" aria-label="Archive assessment" onClick={() => manage(c, 'archive')} disabled={Boolean(busyId)}>
              <ActionIcon name="archive" />
            </button>
          )}
          {canManage && isArchived && (
            <button type="button" className="history-icon-button" title="Restore assessment" aria-label="Restore assessment" onClick={() => manage(c, 'restore')} disabled={Boolean(busyId)}>
              <ActionIcon name="restore" />
            </button>
          )}
          {canManage && (
            <button type="button" className="history-icon-button danger" title="Permanently delete assessment" aria-label="Permanently delete assessment" onClick={() => manage(c, 'delete')} disabled={Boolean(busyId)}>
              <ActionIcon name="delete" />
            </button>
          )}
        </div>
        {selectedId === c.id && (
          <div className="assessment-detail">
            <p><b>Assessment:</b> {label}</p>
            <p><b>Date:</b> {new Date(c.ts).toLocaleString()}</p>
            <p><b>Equipment health score:</b> {isBaseline ? 'Normal sound reference' : (Number.isFinite(Number(c.health)) ? `${Math.round(c.health)} out of 100` : 'Not available')}</p>
            <p><b>System confidence:</b> {Number.isFinite(Number(c.confidence)) ? `${Math.round(c.confidence * 100)}% (how sure the system is)` : 'Not provided'}</p>
            <p><b>Recording:</b> {c.audioFileName || (c.audioAvailable ? 'Available in secure storage' : 'No recording attached')}</p>
            {c.result && (
              <div className="assessment-plain-summary">
                <h5>What this result means</h5>
                <p>{plainAssessmentSummary(c.result, isBaseline)}</p>
                {c.result.rules?.length > 0 && (
                  <>
                    <h5>What the system noticed</h5>
                    <ul>
                      {c.result.rules.filter((rule) => rule.severity >= 0.2).slice(0, 3).map((rule) => (
                        <li key={rule.id}>{NAMES[rule.id] || 'Other sound pattern'}: the system marked this as a {rule.severity >= 0.5 ? 'strong' : 'small'} warning ({Math.round(rule.severity * 100)}%). This is not a fault probability.</li>
                      ))}
                    </ul>
                  </>
                )}
                {c.result.migrated_from_device && <p className="muted small">This older record was brought in from a previous device. Its original recording and detailed sound measurements were not available.</p>}
              </div>
            )}
          </div>
        )}
      </li>
    )
  }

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
          Equipment health scores, oldest to newest: <b>{scoreSequence.join(' → ')}</b> across {monitoringChecks.length} checks. Higher scores generally indicate a healthier sound pattern.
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
        {baselineEntries.length > 0 && (
          <li className="baseline-history-group">
            <details>
              <summary>
                <span>Normal sound recordings ({baselineEntries.length})</span>
                <span className="muted">{latestBaseline ? new Date(latestBaseline.ts).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : ''}</span>
              </summary>
              <ul className="checks baseline-history-list">{baselineEntries.map(renderEntry)}</ul>
            </details>
          </li>
        )}
        {monitoringEntries.map(renderEntry)}
      </ul>
      {error && <p className="muted small" role="alert">{error}</p>}
    </div>
  )
}
