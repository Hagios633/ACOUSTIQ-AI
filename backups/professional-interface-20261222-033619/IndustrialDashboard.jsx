import { useEffect, useMemo, useState } from 'react'

const STORAGE_KEY = 'acoustiq_motor_assessments_v1'

function readAssessments() {
  try {
    const value = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]')
    return Array.isArray(value) ? value : []
  } catch {
    return []
  }
}

function Metric({ label, value, detail, tone = '' }) {
  return (
    <article className="dash-metric">
      <span className="dash-label">{label}</span>
      <strong className={tone}>{value}</strong>
      {detail && <small>{detail}</small>}
    </article>
  )
}

function Status({ children, tone = 'neutral' }) {
  return <span className={`dash-status ${tone}`}>{children}</span>
}

function formatDate(value) {
  if (!value) return 'Date unavailable'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? 'Date unavailable' : date.toLocaleString()
}

export default function IndustrialDashboard({ machines = [], checks = [], onNavigate }) {
  const [assessments, setAssessments] = useState(readAssessments)

  useEffect(() => {
    const refresh = () => setAssessments(readAssessments())
    window.addEventListener('storage', refresh)
    window.addEventListener('acoustiq-assessments-updated', refresh)
    return () => {
      window.removeEventListener('storage', refresh)
      window.removeEventListener('acoustiq-assessments-updated', refresh)
    }
  }, [])

  const latest = assessments[0]
  const attention = assessments.filter((item) => item.comparison === 'Both evidence channels elevated').length
  const recentChecks = checks.length
  const latestFeatures = latest?.features || {}

  const featureRows = useMemo(() => [
    ['Upper band', latestFeatures.upper_1000_2500, ''],
    ['High band', latestFeatures.high_2500_7500, ''],
    ['Envelope ratio', latestFeatures.hf_envelope_peak_ratio_db, ' dB'],
    ['Spectral centroid', latestFeatures.spectral_centroid_hz, ' Hz'],
  ].filter((item) => item[1] !== undefined && item[1] !== null), [latestFeatures])

  return (
    <main className="industrial-dashboard">
      <section className="dash-welcome">
        <div>
          <div className="dash-eyebrow"><span className="dash-live-dot" /> INDUSTRIAL CONDITION MONITORING</div>
          <h1>Operations overview</h1>
          <p>Monitor machine acoustic condition, review assessments and track changes over time.</p>
        </div>
        <button className="dash-primary" onClick={() => onNavigate('prototype')}>
          + New motor assessment
        </button>
      </section>

      <section className="dash-metrics">
        <Metric label="MACHINES REGISTERED" value={machines.length} detail="Stetho machine profiles" />
        <Metric label="STETHO CHECKS" value={recentChecks} detail="On-device acoustic checks" />
        <Metric label="MOTOR AI ASSESSMENTS" value={assessments.length} detail="Saved local reports" />
        <Metric label="ELEVATED COMPARISONS" value={attention} detail="Both evidence channels elevated" tone={attention ? 'dash-warning-text' : ''} />
      </section>

      <section className="dash-main-grid">
        <article className="dash-panel dash-latest">
          <div className="dash-panel-heading">
            <div>
              <span className="dash-eyebrow">LATEST MOTOR AI RESULT</span>
              <h2>Latest assessment</h2>
            </div>
            {latest && <Status tone="info">Experimental V1</Status>}
          </div>

          {latest ? (
            <>
              <div className="dash-result-heading">
                <div>
                  <strong>{latest.machineName || 'Unassigned motor'}</strong>
                  <small>{formatDate(latest.createdAt)}</small>
                </div>
                <Status tone={latest.comparison === 'Both evidence channels elevated' ? 'warning' : 'info'}>
                  {latest.comparison || 'Assessment completed'}
                </Status>
              </div>

              <div className="dash-result-stats">
                <div><span>Motor Signature median</span><strong>{Number(latest.median).toFixed(2)}</strong></div>
                <div><span>Temporal occupancy</span><strong>{Number(latest.occupancy).toFixed(2)}%</strong></div>
                <div><span>Temporal events</span><strong>{latest.eventCount ?? '—'}</strong></div>
              </div>

              <div className="dash-feature-list">
                {featureRows.map(([label, value, unit]) => (
                  <div className="dash-feature-row" key={label}>
                    <span>{label}</span>
                    <strong>{Number(value).toFixed(3)}{unit}</strong>
                  </div>
                ))}
              </div>
              <button className="dash-secondary" onClick={() => onNavigate('prototype')}>Open Motor AI</button>
            </>
          ) : (
            <div className="dash-empty">
              <div className="dash-empty-icon">⌁</div>
              <h3>No motor assessments yet</h3>
              <p>Upload a motor recording to generate your first assessment report.</p>
              <button className="dash-primary" onClick={() => onNavigate('prototype')}>Start assessment</button>
            </div>
          )}
        </article>

        <article className="dash-panel">
          <div className="dash-panel-heading">
            <div>
              <span className="dash-eyebrow">ASSET REGISTER</span>
              <h2>Registered machines</h2>
            </div>
            <button className="dash-text-button" onClick={() => onNavigate('history')}>Manage</button>
          </div>

          {machines.length ? (
            <div className="dash-machine-list">
              {machines.slice(0, 6).map((machine) => (
                <div className="dash-machine" key={machine.id}>
                  <div className="dash-machine-icon">M</div>
                  <div className="dash-machine-info">
                    <strong>{machine.name}</strong>
                    <small>{machine.demo ? 'Demo equipment' : 'Stetho asset'} · {machine.baseline ? 'Baseline available' : 'Baseline required'}</small>
                  </div>
                  <Status tone={machine.baseline ? 'success' : 'neutral'}>
                    {machine.baseline ? 'Ready' : 'Setup'}
                  </Status>
                </div>
              ))}
            </div>
          ) : (
            <div className="dash-empty compact">
              <h3>No machines registered</h3>
              <p>Add a machine in the Listen section to begin on-device monitoring.</p>
              <button className="dash-secondary" onClick={() => onNavigate('listen')}>Open Stetho</button>
            </div>
          )}
        </article>
      </section>

      <section className="dash-panel dash-history-panel">
        <div className="dash-panel-heading">
          <div>
            <span className="dash-eyebrow">ASSESSMENT LOG</span>
            <h2>Recent motor assessments</h2>
          </div>
          <button className="dash-text-button" onClick={() => onNavigate('prototype')}>Open Motor AI</button>
        </div>

        {assessments.length ? (
          <div className="dash-table-wrap">
            <table className="dash-table">
              <thead><tr><th>Machine</th><th>Date</th><th>Signature median</th><th>Temporal occupancy</th><th>Evidence comparison</th></tr></thead>
              <tbody>
                {assessments.slice(0, 8).map((item) => (
                  <tr key={item.id}>
                    <td>{item.machineName || 'Unassigned motor'}</td>
                    <td>{formatDate(item.createdAt)}</td>
                    <td>{Number(item.median).toFixed(2)}</td>
                    <td>{Number(item.occupancy).toFixed(2)}%</td>
                    <td><Status tone={item.comparison === 'Both evidence channels elevated' ? 'warning' : 'info'}>{item.comparison || 'Completed'}</Status></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <p className="dash-muted">Your completed Motor AI assessments will appear here.</p>}
      </section>

      <section className="dash-disclaimer">
        <strong>Prototype status</strong>
        <p>Motor Assessment V1 is an experimental acoustic screening tool. Results are not a confirmed fault diagnosis, probability of failure, or universal alarm threshold. Verify findings using appropriate inspection and maintenance procedures.</p>
      </section>
    </main>
  )
}
