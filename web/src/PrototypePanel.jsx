import { useRef, useState } from 'react'

const STORAGE_KEY = 'acoustiq_motor_assessments_v1'

function number(value, digits = 2) {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed.toLocaleString(undefined, { maximumFractionDigits: digits }) : '—'
}

function readHistory() {
  try {
    const value = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]')
    return Array.isArray(value) ? value : []
  } catch {
    return []
  }
}

function saveHistory(item) {
  const history = [item, ...readHistory()].slice(0, 100)
  localStorage.setItem(STORAGE_KEY, JSON.stringify(history))
  window.dispatchEvent(new Event('acoustiq-assessments-updated'))
}

function downloadFile(name, content, type) {
  const blob = new Blob([content], { type })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = name
  document.body.appendChild(link)
  link.click()
  link.remove()
  URL.revokeObjectURL(url)
}

function Metric({ label, value, detail }) {
  return (
    <div className="motor-metric">
      <span>{label}</span>
      <strong>{value}</strong>
      {detail && <small>{detail}</small>}
    </div>
  )
}

function FeatureBar({ label, value, max }) {
  const width = Number.isFinite(Number(value)) && max > 0
    ? Math.max(2, Math.min(100, Number(value) / max * 100))
    : 2
  return (
    <div className="motor-feature-chart-row">
      <div><span>{label}</span><strong>{number(value, 4)}</strong></div>
      <div className="motor-feature-track"><i style={{ width: `${width}%` }} /></div>
    </div>
  )
}

export default function PrototypePanel() {
  const [file, setFile] = useState(null)
  const [machineName, setMachineName] = useState('')
  const [result, setResult] = useState(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [history, setHistory] = useState(readHistory)
  const [dragging, setDragging] = useState(false)
  const inputRef = useRef(null)

  const chooseFile = (candidate) => {
    if (!candidate) return
    if (candidate.size > 100 * 1024 * 1024) {
      setError('File exceeds the 100 MB upload limit.')
      return
    }
    setFile(candidate)
    setResult(null)
    setError('')
  }

  const analyze = async () => {
    if (!file || busy) return
    setBusy(true)
    setError('')
    setResult(null)

    try {
      const body = new FormData()
      body.append('file', file)
      const response = await fetch('/api/analyze', { method: 'POST', body })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(data.detail || data.error || `Analysis failed (${response.status})`)

      setResult(data)

      const signature = data.motor_signature || {}
      const temporal = data.temporal || {}
      const item = {
        id: crypto.randomUUID(),
        createdAt: new Date().toISOString(),
        fileName: file.name,
        machineName: machineName.trim() || file.name.replace(/\.[^.]+$/, ''),
        duration: data.duration_seconds ?? data.duration,
        segments: data.segment_count ?? data.segments,
        median: signature.median,
        p90: signature.p90,
        occupancy: temporal.occupancy_pct ?? temporal.occupancy_percent ?? temporal.occupancy,
        eventCount: temporal.event_count ?? temporal.events?.length ?? data.temporal_events?.length,
        comparison: data.evidence_comparison?.label || data.evidence_comparison || data.comparison || 'Assessment completed',
        features: signature.features || {},
        raw: data,
      }
      saveHistory(item)
      setHistory(readHistory())
    } catch (e) {
      setError(String(e.message || e))
    } finally {
      setBusy(false)
    }
  }

  const exportReport = () => {
    if (!result) return
    const report = {
      product: 'ACOUSTIQ AI Motor Assessment V1',
      exported_at: new Date().toISOString(),
      machine: machineName.trim() || file?.name || 'Unassigned motor',
      source_file: file?.name,
      result,
      limitations: [
        'Experimental acoustic screening; not a confirmed fault diagnosis.',
        'Current reference data consists of two healthy recordings and one faulty-labelled recording.',
        'The faulty label has not been independently verified by inspection or vibration analysis.',
        'No validated universal alarm threshold, sensitivity, specificity or false-alarm rate is established.',
        'Motor anomaly index is exploratory and is not a probability.',
      ],
    }
    downloadFile('acoustiq-motor-assessment.json', JSON.stringify(report, null, 2), 'application/json')
  }

  const exportHistory = () => {
    const rows = [
      ['Date', 'Machine', 'File', 'Signature median', 'Signature P90', 'Temporal occupancy %', 'Temporal events', 'Evidence comparison'],
      ...history.map((item) => [
        item.createdAt, item.machineName, item.fileName, item.median, item.p90,
        item.occupancy, item.eventCount, item.comparison,
      ]),
    ]
    const csv = rows.map((row) => row.map((value) => `"${String(value ?? '').replace(/"/g, '""')}"`).join(',')).join('\r\n')
    downloadFile('acoustiq-motor-assessment-history.csv', csv, 'text/csv;charset=utf-8')
  }

  const signature = result?.motor_signature || {}
  const temporal = result?.temporal || {}
  const features = signature.features || {}
  const events = temporal.events || result?.temporal_events || []
  const comparison = result?.evidence_comparison?.label || result?.evidence_comparison || result?.comparison || 'Not supplied'
  const occupancy = temporal.occupancy_pct ?? temporal.occupancy_percent ?? temporal.occupancy
  const duration = result?.duration_seconds ?? result?.duration
  const segments = result?.segment_count ?? result?.segments
  const median = signature.median
  const p90 = signature.p90
  const elevatedMotor = result?.evidence_comparison?.motor_signature_elevated ?? result?.motor_signature?.elevated
  const elevatedTemporal = result?.evidence_comparison?.temporal_elevated ?? temporal.elevated

  return (
    <main className="motor-screen industrial-motor-screen">
      <section className="motor-heading">
        <div>
          <div className="dash-eyebrow"><span className="dash-live-dot" /> ACOUSTIC DIAGNOSTICS</div>
          <h1>Motor assessment</h1>
          <p>Analyze recorded motor sound using the frozen Motor Signature V1.1 and normalized temporal evidence models.</p>
        </div>
        <span className="motor-version">ENGINE V1.1 · EXPERIMENTAL</span>
      </section>

      <section className="motor-upload motor-upload-pro">
        <div className="motor-section-title">
          <div><span className="dash-eyebrow">RECORDING INPUT</span><h2>Upload motor recording</h2></div>
          <span className="motor-file-limit">MAX 100 MB</span>
        </div>

        <label className="motor-field-label" htmlFor="motor-machine-name">Machine / asset name</label>
        <input id="motor-machine-name" className="motor-machine-input" value={machineName}
          onChange={(event) => setMachineName(event.target.value)} placeholder="e.g. 30 kW drive motor — Line 2" />

        <div className={`motor-dropzone ${dragging ? 'dragging' : ''}`}
          onDragOver={(event) => { event.preventDefault(); setDragging(true) }}
          onDragLeave={() => setDragging(false)}
          onDrop={(event) => { event.preventDefault(); setDragging(false); chooseFile(event.dataTransfer.files?.[0]) }}
          onClick={() => inputRef.current?.click()} role="button" tabIndex={0}
          onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') inputRef.current?.click() }}>
          <input ref={inputRef} type="file" accept=".wav,.m4a,.mp3,.flac,.ogg,audio/*"
            onChange={(event) => chooseFile(event.target.files?.[0])} hidden />
          <div className="motor-upload-symbol">↑</div>
          <strong>{file ? file.name : 'Drop an audio recording here'}</strong>
          <span>{file ? `${(file.size / 1024 / 1024).toFixed(2)} MB · Ready for analysis` : 'or click to browse WAV, M4A, MP3, FLAC or OGG'}</span>
          {file && <button type="button" className="motor-clear-file" onClick={(event) => { event.stopPropagation(); setFile(null); setResult(null) }}>Remove file</button>}
        </div>

        {error && <div className="motor-error">{error}</div>}
        <button className="motor-analyze-button" onClick={analyze} disabled={!file || busy}>
          {busy ? <><span className="motor-spinner" /> Analyzing recording…</> : 'Run motor assessment →'}
        </button>
        <p className="motor-privacy-note">The selected recording is sent to your local ACOUSTIQ AI service at /api/analyze. It is not sent to a cloud AI provider.</p>
      </section>

      {result && (
        <div className="motor-results">
          <section className="motor-result-banner">
            <div>
              <span className="dash-eyebrow">ANALYSIS COMPLETE</span>
              <h2>Acoustic assessment results</h2>
              <p>{file?.name}</p>
            </div>
            <div className="motor-report-actions">
              <button className="dash-secondary" onClick={exportReport}>Export JSON</button>
              <button className="dash-secondary" onClick={() => window.print()}>Print report</button>
            </div>
          </section>

          <section className="motor-metrics motor-metrics-pro">
            <Metric label="RECORDING DURATION" value={`${number(duration)} s`} />
            <Metric label="ANALYZED SEGMENTS" value={number(segments, 0)} />
            <Metric label="SIGNATURE MEDIAN" value={number(median)} detail="Exploratory anomaly index" />
            <Metric label="SIGNATURE P90" value={number(p90)} detail="90th percentile" />
            <Metric label="TEMPORAL OCCUPANCY" value={`${number(occupancy)}%`} detail="Normalized band-RMS event occupancy" />
            <Metric label="TEMPORAL EVENTS" value={number(temporal.event_count ?? events.length, 0)} />
          </section>

          <section className="motor-result-grid">
            <article className="motor-result-card">
              <span className="dash-eyebrow">EVIDENCE COMPARISON</span>
              <h3>{typeof comparison === 'string' ? comparison : 'Evidence comparison returned'}</h3>
              <p>These channels are compared with the current experimental healthy reference. This is not a universal pass/fail threshold.</p>
              <div className="motor-evidence-row">
                <span>Motor Signature elevated</span>
                <strong>{elevatedMotor === undefined ? 'Not supplied' : elevatedMotor ? 'Yes' : 'No'}</strong>
              </div>
              <div className="motor-evidence-row">
                <span>Temporal evidence elevated</span>
                <strong>{elevatedTemporal === undefined ? 'Not supplied' : elevatedTemporal ? 'Yes' : 'No'}</strong>
              </div>
            </article>

            <article className="motor-result-card">
              <span className="dash-eyebrow">MEASURED ACOUSTIC FEATURES</span>
              <h3>Feature profile</h3>
              <div className="motor-feature-chart">
                {Object.keys(features).length ? Object.entries(features).map(([key, value]) => (
                  <FeatureBar key={key} label={key.replaceAll('_', ' ')} value={value}
                    max={Math.max(...Object.values(features).map(Number).filter(Number.isFinite), 0.0001)} />
                )) : <p className="dash-muted">No feature breakdown was returned.</p>}
              </div>
            </article>
          </section>

          <section className="motor-result-card motor-events-card">
            <div className="motor-section-title">
              <div><span className="dash-eyebrow">TEMPORAL ANALYSIS</span><h3>Detected events</h3></div>
              <span className="motor-file-limit">{events.length} EVENTS</span>
            </div>
            {events.length ? (
              <div className="motor-events-table-wrap">
                <table className="dash-table">
                  <thead><tr><th>#</th><th>Start (s)</th><th>End (s)</th><th>Duration (s)</th><th>Peak</th></tr></thead>
                  <tbody>{events.map((event, index) => (
                    <tr key={`${event.start ?? event.start_s ?? index}-${index}`}>
                      <td>{index + 1}</td>
                      <td>{number(event.start ?? event.start_s)}</td>
                      <td>{number(event.end ?? event.end_s)}</td>
                      <td>{number(event.duration ?? event.duration_s)}</td>
                      <td>{number(event.peak ?? event.peak_value ?? event.peak_ratio, 4)}</td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
            ) : <p className="dash-muted">No individual event records were returned.</p>}
          </section>

          <section className="motor-result-card">
            <span className="dash-eyebrow">INTERPRETATION</span>
            <h3>Assessment report</h3>
            <p className="motor-interpretation">{result.interpretation || result.report || result.summary || 'Assessment completed. Review the acoustic features and temporal evidence above.'}</p>
            {Array.isArray(result.limitations) && result.limitations.length > 0 && (
              <>
                <h4>Analysis limitations</h4>
                <ul className="motor-limitations">{result.limitations.map((item, index) => <li key={index}>{typeof item === 'string' ? item : JSON.stringify(item)}</li>)}</ul>
              </>
            )}
          </section>
        </div>
      )}

      <section className="motor-result-card motor-history-card">
        <div className="motor-section-title">
          <div><span className="dash-eyebrow">LOCAL RECORDS</span><h2>Assessment history</h2></div>
          <button className="dash-secondary" onClick={exportHistory} disabled={!history.length}>Export CSV</button>
        </div>
        {history.length ? (
          <div className="motor-events-table-wrap">
            <table className="dash-table">
              <thead><tr><th>Date</th><th>Machine</th><th>Signature median</th><th>Occupancy</th><th>Events</th></tr></thead>
              <tbody>{history.map((item) => (
                <tr key={item.id}>
                  <td>{new Date(item.createdAt).toLocaleString()}</td>
                  <td>{item.machineName}</td>
                  <td>{number(item.median)}</td>
                  <td>{number(item.occupancy)}%</td>
                  <td>{number(item.eventCount, 0)}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        ) : <p className="dash-muted">Completed assessments will be saved in this browser. Audio files are not stored in assessment history.</p>}
      </section>

      <section className="dash-disclaimer">
        <strong>Important engineering limitations</strong>
        <ul>
          <li>This is an experimental acoustic screening tool, not a confirmed fault diagnosis.</li>
          <li>The current comparison dataset contains two healthy recordings and one faulty-labelled recording.</li>
          <li>The faulty label has not been independently verified by inspection or vibration analysis.</li>
          <li>No universal alarm threshold, sensitivity, specificity, false-alarm rate or generalization performance has been established.</li>
          <li>The Motor Anomaly Index is exploratory, not a probability. Temporal occupancy is normalized band-RMS event occupancy, not raw energy occupancy.</li>
        </ul>
      </section>
    </main>
  )
}
