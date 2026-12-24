import { useCallback, useEffect, useRef, useState } from 'react'
import Waterfall from './components/Waterfall.jsx'
import HealthDial, { bandColor } from './components/HealthDial.jsx'
import SpectrumPlot from './components/SpectrumPlot.jsx'
import History from './components/History.jsx'
import { listenMic } from './audio/capture.js'
import { encodeFloatWav } from './cloudApi.js'
import { createAsset, createMonitoringBaseline, createMonitoringCheck, listAssets, listAssessments, listOrganizations, importLegacyMonitoringAssessment, updateAsset } from './cloudApi.js'
import { llmReport } from './dsp/report.js'
import IndustrialDashboard from './IndustrialDashboard.jsx'
import { translate } from './i18n.js'


import { installDOMLocalization } from './dom-localization.js'
const SECONDS = 10

function mapCloudAsset(asset) {
  const metadata = asset.metadata || {}
  return {
    id: asset.id,
    organizationId: asset.organization_id,
    name: asset.name,
    assetType: asset.asset_type,
    siteName: asset.site_name,
    created: Date.parse(asset.created_at) || Date.now(),
    baseline: metadata.monitoring_baseline || null,
  }
}

function mapCloudCheck(row) {
  const result = row.result || {}
  if (result.workflow !== 'monitoring' || !['baseline', 'check'].includes(result.kind)) return null
  return {
    ...result,
    id: row.id,
    machineId: row.asset_id,
    ts: Date.parse(row.assessed_at || row.created_at) || Date.now(),
    health: result.fused?.health,
    label: result.fused?.label,
    confidence: result.fused?.confidence,
    kind: result.kind,
    audioAvailable: Boolean(row.audio_available),
    audioFileName: row.audio_file_name || null,
    archivedAt: row.archived_at || null,
    result,
    evidence: row.evidence || {},
  }
}

const VERDICT = {
  healthy: 'Healthy',
  imbalance: 'Fan imbalance',
  misalignment: 'Parts out of line',
  looseness: 'Loose parts',
  bearing: 'Possible bearing wear',
  airflow: 'Restricted airflow',
  anomaly: 'Unusual sound pattern',
}

const NAVIGATION = [
  { id: 'dashboard', label: 'Overview', icon: 'dashboard', group: 'WORKSPACE' },
  { id: 'workflow', label: 'Monitoring Workflow', icon: 'workflow', group: 'MONITORING' },
  { id: 'listen', label: 'Acoustic Monitor', icon: 'audio', group: 'MONITORING' },
  { id: 'history', label: 'Assessment History', icon: 'history', group: 'RECORDS' },
  { id: 'assets', label: 'Asset Register', icon: 'assets', group: 'RECORDS' },
]

function NavIcon({ name }) {
  const paths = {
    dashboard: <><rect x="3" y="3" width="8" height="8" rx="1.5"/><rect x="13" y="3" width="8" height="5" rx="1.5"/><rect x="13" y="10" width="8" height="11" rx="1.5"/><rect x="3" y="13" width="8" height="8" rx="1.5"/></>,
    workflow: <><path d="M6 4h12M6 12h12M6 20h12"/><circle cx="4" cy="4" r="1"/><circle cx="20" cy="12" r="1"/><circle cx="4" cy="20" r="1"/></>,
    audio: <path d="M3 10v4M7 6v12M11 3v18M15 7v10M19 10v4M23 11v2"/>,
    motor: <><circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h4l2-4 4 8 2-4h5"/></>,
    history: <><path d="M3 12a9 9 0 1 0 2.7-6.4L3 8"/><path d="M3 3v5h5M12 7v5l3 2"/></>,
    assets: <><path d="M4 7.5 12 3l8 4.5v9L12 21l-8-4.5z"/><path d="m4 7.5 8 4.7 8-4.7M12 12.2V21"/></>,
  }
  return <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><g fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">{paths[name]}</g></svg>
}

const fmt = (value, digits = 1) =>
  Number.isFinite(Number(value))
    ? Math.abs(Number(value)) >= 100
      ? Math.round(Number(value))
      : Number(value).toFixed(digits)
    : '—'

function ListenButton({ mode, progress, onClick, disabled }) {
  const radius = 86
  const circumference = 2 * Math.PI * radius
  const listening = mode === 'listening'

  return (
    <button
      id="listen"
      className={`listen ${listening ? 'on' : ''}`}
      onClick={onClick}
      disabled={disabled}
      aria-label={listening ? 'Listening' : 'Listen'}
    >
      <span className="pulse" />
      <span className="pulse p2" />
      <svg viewBox="0 0 200 200" className="ring">
        <circle cx="100" cy="100" r={radius} className="ring-track" />
        {listening && (
          <circle
            cx="100"
            cy="100"
            r={radius}
            className="ring-fill"
            strokeDasharray={circumference}
            strokeDashoffset={circumference * (1 - progress)}
          />
        )}
      </svg>
      <span className="listen-inner">
        <svg viewBox="0 0 24 24" className="steth" aria-hidden="true">
          <path d="M6 3v6a5 5 0 0 0 10 0V3M6 3H4.5M16 3h1.5M11 14v2a5 5 0 0 0 10 0v-2.2" />
          <circle cx="21" cy="11.5" r="2.3" />
        </svg>
        <b>
          {listening
            ? `${Math.ceil(SECONDS * (1 - progress))}s`
            : mode === 'baseline'
              ? 'Normal sound'
              : 'Listen'}
        </b>
      </span>
    </button>
  )
}

const EVIDENCE_LABELS = {
  "4x-10x harmonic modulation change": "Higher-pitched vibration patterns",
  "half-order (0.5x, 1.5x, 2.5x) change": "Vibration between normal rotation steps",
  "shaft harmonics present": "Repeated vibration patterns",
  "1x shaft modulation change": "Vibration linked to each full shaft turn",
  "2x shaft modulation change": "Vibration occurring twice per shaft turn",
  "3x shaft modulation change": "Vibration occurring three times per shaft turn",
  "2x/1x ratio": "Comparison of vibration once and twice per turn",
  "2.5-7.5 kHz energy change": "Higher-frequency sound energy",
  "high-band kurtosis": "Sharp or impact-like sound changes",
  "non-synchronous tone prominence": "Unusual tones not tied to shaft speed",
  "broadband noise floor change": "Overall background noise level",
  "blade-pass tonality change": "Fan blade sound pattern",
  "speed change": "Change in running speed",
}

function Evidence({ res, baseline }) {
  const top = res.rules[0]
  return (
    <section className="card">
      <h3>What the recording showed</h3>
      <p className="muted small">These indicators compare the current recording with this equipment’s normal sound. The percentage shows how strongly the system flagged a sound pattern. It is not the probability that a fault exists.</p>
      <div className="rules">
        {res.rules.map((rule) => (
          <div key={rule.id} className="rule">
            <span>{VERDICT[rule.id] || rule.name}</span>
            <div className="bar">
              <i style={{ width: `${Math.max(2, rule.severity * 100)}%`, background: rule.severity >= 0.5 ? 'var(--bad)' : rule.severity > 0.2 ? 'var(--warn)' : 'var(--ok)' }} />
            </div>
            <span className="mono">{Math.round(rule.severity * 100)}%</span>
          </div>
        ))}
      </div>
      {top && (
        <>
          <h4>What was compared</h4>
          <p className="muted small">The values below show how the latest recording compares with the normal recording saved for this equipment.</p>
          <table className="ev">
            <thead><tr><th>Sound or movement checked</th><th>Current</th><th>Normal</th></tr></thead>
            <tbody>
              {top.evidence.map(([name, now, base, unit]) => (
                <tr key={name}>
                  <td>{EVIDENCE_LABELS[name] || name.replace(/\b(1x|2x|3x|4x|10x)\b/g, (_, v) => ({ '1x': 'once per turn', '2x': 'twice per turn', '3x': 'three times per turn', '4x': 'four times per turn', '10x': 'ten times per turn' }[v])).replace(/modulation/gi, 'vibration pattern').replace(/\bchange\b/gi, 'difference')}</td>
                  <td className="mono">{unit === 'dB' && base === 0 && now > 0 ? '+' : ''}{fmt(now)}{unit === 'dB' ? ' decibels' : unit && unit !== 'count' && unit !== 'ratio' ? ` ${unit}` : ''}</td>
                  <td className="mono muted">{base === 0 && (unit === 'dB' || unit === '%') ? '0' : fmt(base)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
      <h4>Sound pattern comparison</h4>
      <p className="muted small">This chart compares sound patterns in the latest recording (current) with the equipment’s saved normal recording.</p>
      <SpectrumPlot env={res.spectra.env} baseEnv={baseline.env} f1={res.measures.f1_hz} />
      <p className="legend"><i className="sw now" /> Current recording <i className="sw base" /> Normal recording</p>
      <p className="muted small">The system uses the equipment’s running speed (about {Math.round(res.measures.rpm)} revolutions per minute) to line up the sound patterns for comparison.</p>
      <p className="muted small">The 1×, 2× and 3× markers mean a sound pattern repeats once, twice or three times during one full turn of the rotating shaft.</p>
    </section>
  )
}

function Navigation({ tab, onNavigate, mobile = false, t }) {
  return (
    <nav className={mobile ? 'ac-mobile-nav' : 'ac-sidebar-nav'}>
      {!mobile && <div className="ac-nav-label">{t('WORKSPACE')}</div>}
      {NAVIGATION.map((item) => (
        <button
          key={item.id}
          type="button"
          className={`ac-nav-item ${tab === item.id ? 'active' : ''}`}
          onClick={() => onNavigate(item.id)}
          aria-current={tab === item.id ? 'page' : undefined}
        >
          <span className="ac-nav-icon"><NavIcon name={item.icon} /></span>
          <span>{t(item.label)}</span>
          {tab === item.id && <span className="ac-nav-indicator" />}
        </button>
      ))}
    </nav>
  )
}

function App({ user, onSignOut }) {
  const [machines, setMachines] = useState([])
  const [mid, setMid] = useState(null)
  const [organizations, setOrganizations] = useState([])
  const [organizationId, setOrganizationId] = useState('')
  const [tab, setTab] = useState(() => {
    const moduleFromUrl = window.location.hash.replace(/^#/, '')
    const validModules = ['dashboard', 'workflow', 'listen', 'history', 'assets']
    return validModules.includes(moduleFromUrl) ? moduleFromUrl : 'dashboard'
  })

  useEffect(() => {
    const validModules = ['dashboard', 'workflow', 'listen', 'history', 'assets']
    const currentHash = window.location.hash.replace(/^#/, '')
    if (validModules.includes(tab) && currentHash !== tab) {
      const nextUrl = `${window.location.pathname}${window.location.search}#${tab}`
      window.history.replaceState(null, '', nextUrl)
    }
  }, [tab])

  const [language, setLanguage] = useState(() => localStorage.getItem('acoustiq-language') || 'en')
  const t = (value) => translate(value, language)
  useEffect(() => installDOMLocalization((value, lang) => translate(value, lang), language), [language])

  const [state, setState] = useState('idle')
  const [uploading, setUploading] = useState(false)
  const [progress, setProgress] = useState(0)
  const [analyser, setAnalyser] = useState(null)
  const [res, setRes] = useState(null)
  const [checks, setChecks] = useState([])
  const [err, setErr] = useState(null)
  const [newName, setNewName] = useState('')
  const [llm, setLlm] = useState(null)
  const [migrationBusy, setMigrationBusy] = useState(false)
  const [migrationMessage, setMigrationMessage] = useState('')
  const [legacyMigrationDone, setLegacyMigrationDone] = useState(() => localStorage.getItem('acoustiq_local_db_migrated_v1') === 'true')
  const session = useRef(null)

  const machine = machines.find((item) => item.id === mid)
  const selectedOrganization = organizations.find((item) => item.id === organizationId)
  const machineOrganization = organizations.find((item) => item.id === machine?.organizationId)
  const canWrite = ['customer_admin', 'staff'].includes(machineOrganization?.role)
  const canManageAssessments = machineOrganization?.role === 'customer_admin'
  const canCreate = ['customer_admin', 'staff'].includes(selectedOrganization?.role)

  const refresh = useCallback(async () => {
    const [orgResponse, assetResponse] = await Promise.all([listOrganizations(), listAssets()])
    const orgItems = orgResponse.items || []
    const items = (assetResponse.items || []).map(mapCloudAsset).sort((a, b) => a.created - b.created)
    setOrganizations(orgItems)
    setOrganizationId((current) => orgItems.some((item) => item.id === current) ? current : (orgItems[0]?.id || ''))
    setMachines(items)
    setMid((current) => items.some((item) => item.id === current) ? current : (items[0]?.id || null))
    return items
  }, [])

  const refreshHistory = useCallback(async (assetId, includeArchived = false) => {
    if (!assetId) { setChecks([]); return }
    const response = await listAssessments(assetId, 100, includeArchived)
    setChecks((response.items || []).map(mapCloudCheck).filter(Boolean))
  }, [])

  useEffect(() => {
    refresh().catch((error) => setErr(String(error.message || error)))
  }, [refresh])

  useEffect(() => {
    refreshHistory(mid).catch((error) => setErr(String(error.message || error)))
  }, [mid, refreshHistory])

  useEffect(() => {
    if (machine?.organizationId) setOrganizationId(machine.organizationId)
  }, [mid, machine?.organizationId])

  useEffect(() => {
    localStorage.setItem('acoustiq-language', language)
    document.documentElement.lang = language
  }, [language])

  const navigate = (nextTab) => {
    setTab(nextTab)
    setErr(null)
  }

  const addMachine = async (name) => {
    if (!organizationId || !canCreate) {
      setErr(!organizationId ? 'No active organisation is linked to this account.' : 'This membership is read-only.')
      return
    }
    try {
      const response = await createAsset({
        organization_id: organizationId,
        name: name || 'My machine',
        asset_type: 'motor',
        metadata: {},
      })
      const item = mapCloudAsset(response.item)
      await refresh()
      setMid(item.id)
      setState('idle')
      setRes(null)
      setNewName('')
      setTab('listen')
    } catch (error) {
      setErr(String(error.message || error))
    }
  }

  const listen = async () => {
    if (!machine || state === 'listening' || state === 'analyzing' || uploading) return
    if (!canWrite) {
      setErr('This membership is read-only. Ask your organisation administrator for staff access.')
      return
    }

    setErr(null)
    setRes(null)
    setLlm(null)
    setProgress(0)
    const isBaseline = !machine.baseline

    try {
      const source = await listenMic(SECONDS, setProgress)

      session.current = source
      setAnalyser(source.analyser)
      setState('listening')
      const audio = await source.done
      setState('analyzing')

      const filename = `${machine.name.replace(/[^a-zA-Z0-9_-]+/g, '-')}-${Date.now()}.wav`
      const recording = new File([encodeFloatWav(audio, 16000)], filename, { type: 'audio/wav' })
      if (isBaseline) {
        await createMonitoringBaseline(machine.id, recording)
        await refresh()
        setState('baseline-done')
        refreshHistory(machine.id).catch((error) => setErr(`Baseline saved, but history could not refresh: ${error.message || error}`))
      } else {
        const response = await createMonitoringCheck(machine.id, recording)
        setRes(response.result)
        setState('result')
        refreshHistory(machine.id).catch((error) => setErr(`Assessment completed, but history could not refresh: ${error.message || error}`))
      }
    } catch (error) {
      console.error(error)
      setErr(
        error.name === 'NotAllowedError'
          ? 'Microphone permission was denied.'
          : String(error.message || error),
      )
      setState('idle')
    }
  }

  const importAudio = async (event) => {
    const file = event.target.files?.[0]
    if (!file) return
    const allowedExtensions = ['.wav', '.m4a', '.mp3', '.flac', '.ogg']
    const extension = file.name.toLowerCase().slice(file.name.lastIndexOf('.'))
    const isAudio = allowedExtensions.includes(extension)

    if (!machine) {
      setErr('Select an equipment profile before importing audio.')
      event.target.value = ''
      return
    }
    if (!canWrite) {
      setErr('This membership is read-only. Ask your organisation administrator for staff access.')
      event.target.value = ''
      return
    }
    if (!isAudio) {
      setErr('Choose a supported audio recording: WAV, M4A, MP3, FLAC or OGG.')
      event.target.value = ''
      return
    }
    if (file.size === 0) {
      setErr('The selected audio file is empty.')
      event.target.value = ''
      return
    }
    if (file.size > 100 * 1024 * 1024) {
      setErr('The audio file exceeds the 100 MB upload limit.')
      event.target.value = ''
      return
    }
    if (state === 'listening' || state === 'analyzing' || uploading) {
      event.target.value = ''
      return
    }

    const isBaseline = !machine.baseline
    setErr(null)
    setRes(null)
    setLlm(null)
    setUploading(true)
    setState('uploading')
    try {
      if (isBaseline) {
        await createMonitoringBaseline(machine.id, file)
        await refresh()
        setState('baseline-done')
        refreshHistory(machine.id).catch((error) => setErr(`Baseline saved, but history could not refresh: ${error.message || error}`))
      } else {
        const response = await createMonitoringCheck(machine.id, file)
        setRes(response.result)
        setState('result')
        refreshHistory(machine.id).catch((error) => setErr(`Assessment completed, but history could not refresh: ${error.message || error}`))
      }
    } catch (error) {
      console.error('Imported audio processing failed:', error)
      setErr(String(error.message || error))
      setState('idle')
    } finally {
      setUploading(false)
      event.target.value = ''
    }
  }

  const migrateLegacyData = async () => {
    if (!organizationId || !canCreate || migrationBusy || legacyMigrationDone) return
    setMigrationBusy(true)
    setMigrationMessage('')
    try {
      const legacy = await import('./store/db.js')
      const localMachines = await legacy.listMachines()
      if (!localMachines.length) {
        localStorage.setItem('acoustiq_local_db_migrated_v1', 'true')
        setLegacyMigrationDone(true)
        setMigrationMessage('No previous device assets were found.')
        return
      }
      const cloudResponse = await listAssets()
      const cloudAssets = [...(cloudResponse.items || [])]
      let importedAssets = 0
      let importedChecks = 0

      for (const localMachine of localMachines) {
        let cloudAsset = cloudAssets.find((item) => item.metadata?.legacy_local_id === String(localMachine.id))
        if (!cloudAsset) {
          const metadata = {
            legacy_local_id: String(localMachine.id),
            migrated_from_device: true,
          }
          if (localMachine.baseline) metadata.monitoring_baseline = localMachine.baseline
          const created = await createAsset({
            organization_id: organizationId,
            name: localMachine.name || 'Imported equipment',
            asset_type: localMachine.assetType || localMachine.type || 'motor',
            metadata,
          })
          cloudAsset = created.item
          cloudAssets.push(cloudAsset)
          importedAssets += 1
        }

        const localChecks = await legacy.machineHistory(localMachine.id)
        for (const check of localChecks) {
          const health = Number(check.health) || 0
          const label = check.label || 'anomaly'
          const result = {
            workflow: 'monitoring',
            kind: 'check',
            migrated_from_device: true,
            ts: Number(check.ts) || Date.now(),
            fused: {
              health,
              label,
              confidence: Number(check.confidence) || 0,
              band: health >= 80 ? 'green' : health >= 50 ? 'yellow' : 'red',
            },
            evidence: {
              machine: localMachine.name || 'Imported equipment',
              health,
              label,
              confidence: Number(check.confidence) || 0,
              source: 'Previous device history',
            },
            report: { text: 'Imported from previous device history. The original audio recording and detailed acoustic evidence were not available for migration.' },
          }
          const response = await importLegacyMonitoringAssessment({
            asset_id: cloudAsset.id,
            legacy_id: `${localMachine.id}:${check.id ?? check.ts}`,
            assessed_at: new Date(Number(check.ts) || Date.now()).toISOString(),
            result,
            evidence: result.evidence,
          })
          if (!response.duplicate) importedChecks += 1
        }
      }
      await refresh()
      localStorage.setItem('acoustiq_local_db_migrated_v1', 'true')
      setLegacyMigrationDone(true)
      setMigrationMessage(`Imported ${importedAssets} equipment profiles and ${importedChecks} monitoring history records. Original device data remains as a local backup.`)
    } catch (error) {
      setMigrationMessage(String(error.message || error))
    } finally {
      setMigrationBusy(false)
    }
  }

  const rewrite = async () => {
    if (!res) return
    setLlm({ busy: true })

    try {
      setLlm(await llmReport(res.evidence))
    } catch (error) {
      setLlm({ error: String(error.message || error) })
    }
  }

  const removeMachine = async (id) => {
    const target = machines.find((item) => item.id === id)
    const assetName = target?.name || 'this equipment'

    const confirmed = window.confirm(
      `Delete "${assetName}" from the Asset Register? The equipment profile will be removed. Existing monitoring records and assessment history will be retained.`
    )

    if (!confirmed) return
    const targetOrg = organizations.find((item) => item.id === target?.organizationId)
    if (targetOrg?.role !== 'customer_admin') { setErr('Only an organisation administrator can archive equipment.'); return }

    try {
      await updateAsset(id, { archived: true })

      if (mid === id) {
        setMid(null)
        setState('idle')
        setRes(null)
        setErr(null)
      }

      await refresh()
    } catch (error) {
      console.error('Asset deletion failed:', error)
      window.alert('The equipment could not be deleted. Please try again.')
    }
  }

  const mode =
    state === 'listening'
      ? 'listening'
      : machine && !machine.baseline
        ? 'baseline'
        : 'listen'

  const pageTitle = {
    dashboard: 'Operations Overview',
    workflow: 'Monitoring Workflow',
    listen: 'Acoustic Monitor',
    history: 'Assessment History',
    assets: 'Asset Register',
  }[tab]

  return (
    <div className="app acoustiq-app">
      <aside className="ac-sidebar">
        <div className="ac-brand">
          <div className="ac-brand-mark">
            <span />
            <span />
            <span />
          </div>
          <div className="ac-brand-copy">
            <strong>ACOUSTIQ<span> AI</span></strong>
            <small>INDUSTRIAL INTELLIGENCE</small>
          </div>
        </div>

        <div className="ac-sidebar-divider" />

        <Navigation tab={tab} onNavigate={navigate} t={t} />

        <div className="ac-sidebar-bottom">
          <div className="ac-platform-status">
            <span className="ac-status-indicator" />
            <div>
              <strong>{t("Cloud platform")}</strong>
              <small>{t("Hosted audio processing")}</small>
            </div>
          </div>
          <div className="ac-developer-credit">
            <span>ENGINEERED SOFTWARE</span>
            <strong>Developed by Davitech</strong>
          </div>
        </div>
      </aside>

      <div className="ac-main">
        <header className="ac-topbar">
          <div className="ac-topbar-heading">
            <span className="ac-topbar-kicker">ACOUSTIQ AI / WORKSPACE</span>
            <h1>{t(pageTitle)}</h1>
          </div>

          <div className="ac-topbar-actions">
            <div className="ac-platform-chip">
              <span className="ac-status-indicator" />
              {t('Cloud processing')}
            </div>
            <label className="ac-language-control">
              <span>{t('Settings')}</span>
              <select aria-label="Interface language" value={language} onChange={(event) => setLanguage(event.target.value)}>
                <option value="en">English</option><option value="fr">Français</option><option value="zh">中文</option><option value="de">Deutsch</option><option value="tr">Türkçe</option>
              </select>
            </label>

            <details className="ac-account-menu">
              <summary aria-label="Account menu">
                <span className="ac-account-avatar" aria-hidden="true">{(user?.email || "U").charAt(0).toUpperCase()}</span>
                <span className="ac-account-email">{user?.email || "Account"}</span>
                <span className="ac-account-chevron" aria-hidden="true">▾</span>
              </summary>
              <div className="ac-account-popover">
                <span className="ac-account-label">SIGNED IN AS</span>
                <strong title={user?.email || ""}>{user?.email || "Account"}</strong>
                <button type="button" onClick={async () => {
                  try { await onSignOut?.() }
                  catch (error) { window.alert(error?.message || "Unable to sign out. Please try again.") }
                }}>Sign out</button>
              </div>
            </details>
            {organizations.length > 1 && (
              <label className="ac-asset-selector">
                <span>{t('ORGANISATION')}</span>
                <select value={organizationId} onChange={(event) => {
                  setOrganizationId(event.target.value)
                  setMid(null); setRes(null); setChecks([]); setState('idle')
                }}>
                  {organizations.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                </select>
              </label>
            )}

            {organizations.length > 1 && (
              <label className="ac-asset-selector">
                <span>{t('ORGANISATION')}</span>
                <select value={organizationId} onChange={(event) => {
                  const nextOrg = event.target.value
                  setOrganizationId(nextOrg)
                  const firstAsset = machines.find((item) => item.organizationId === nextOrg)
                  setMid(firstAsset?.id || null)
                  setRes(null); setChecks([]); setState('idle'); setErr(null)
                }}>
                  {organizations.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                </select>
              </label>
            )}
            {machines.filter((item) => item.organizationId === organizationId).length > 0 && (
              <label className="ac-asset-selector">
                <span>{t('ACTIVE ASSET')}</span>
                <select
                  id="machine"
                  value={mid ?? ''}
                  onChange={(event) => {
                    setMid(event.target.value)
                    setState('idle')
                    setRes(null)
                    setErr(null)
                  }}
                >
                  {machines.filter((item) => item.organizationId === organizationId).map((item) => (
                    <option key={item.id} value={item.id}>{item.name}</option>
                  ))}
                </select>
              </label>
            )}
          </div>
        </header>

        <main className="ac-content">
          {tab === 'dashboard' && (
            <IndustrialDashboard language={language}
              machines={machines}
              checks={checks}
              onNavigate={navigate}
              t={t}
            />
          )}


                {tab === 'workflow' && (


                  <div className="ac-page workflow-page">


                    <section className="workflow-intro">


                      <span className="workflow-eyebrow">{t("OPERATING PROCEDURE")}</span>


                      <h2>{t("Monitoring Workflow")}</h2>


                      <p>{t("Follow these four stages to register equipment, establish a reference recording, assess its acoustic condition and retain results for future review.")}</p>


                    </section>





                    <section className="workflow-steps" aria-label={t("Monitoring workflow stages")}>


                      <article className="workflow-step">


                        <div className="workflow-step-number">01</div>


                        <div className="workflow-step-content">


                          <span className="workflow-stage-label">{t("ASSET SETUP")}</span>


                          <h3>{t("Register Equipment")}</h3>


                          <p>{t("Add the motor, pump or fan you intend to monitor. Select the correct asset before recording.")}</p>


                          <button type="button" className="workflow-action" onClick={() => navigate('assets')}>{t("Open Asset Register")} <span aria-hidden="true">→</span></button>


                        </div>


                      </article>





                      <article className="workflow-step">


                        <div className="workflow-step-number">02</div>


                        <div className="workflow-step-content">


                          <span className="workflow-stage-label">{t("REFERENCE RECORDING")}</span>


                          <h3>{t("Record normal sound")}</h3>


                          <p>{t("Record the equipment under normal, representative operating conditions. Keep recording distance, operating load and measurement conditions consistent during future recordings.")}</p>


                          <button type="button" className="workflow-action" onClick={() => navigate('listen')}>{t("Open Acoustic Monitor")} <span aria-hidden="true">→</span></button>


                        </div>


                      </article>





                      <article className="workflow-step">


                        <div className="workflow-step-number">03</div>


                        <div className="workflow-step-content">


                          <span className="workflow-stage-label">{t("CONDITION ASSESSMENT")}</span>


                          <h3>{t("Run Assessment")}</h3>


                          <p>{t("Capture a new recording using Acoustic Monitor. Use Motor Intelligence to examine motor acoustic characteristics and review available assessment evidence. Treat findings as engineering support, not a substitute for physical inspection.")}</p>


                          <div className="workflow-actions">


                            <button type="button" className="workflow-action" onClick={() => navigate('listen')}>{t("Record Sound")} <span aria-hidden="true">→</span></button>



                          </div>


                        </div>


                      </article>





                      <article className="workflow-step">


                        <div className="workflow-step-number">04</div>


                        <div className="workflow-step-content">


                          <span className="workflow-stage-label">{t("REVIEW & RECORDS")}</span>


                          <h3>{t("Review and Retain")}</h3>


                          <p>{t("Review assessment evidence and available equipment history. Retain results so future monitoring can be compared with previous observations.")}</p>


                          <button type="button" className="workflow-action" onClick={() => navigate('history')}>{t("Open Assessment History")} <span aria-hidden="true">→</span></button>


                        </div>


                      </article>


                    </section>





                    <div className="workflow-note">


                      <strong>{t("Monitoring discipline")}</strong>


                      <p>{t("Consistent recording conditions improve the usefulness of comparisons. Investigate unusual findings with appropriate maintenance checks before making equipment decisions.")}</p>


                    </div>


                  </div>


                )}




          {tab === 'listen' && (
            <div className="ac-page">
              {!machine && (
                <section className="card onboard">
                  <div className="ac-page-eyebrow">{t("ASSET SETUP")}</div>
                  <h2>{t('Start monitoring your equipment')}</h2>
                  <p>
                    Create an asset profile to establish its normal acoustic
                    baseline and monitor changes over time.
                  </p>
                  <div className="row">
                    <input
                      id="name"
                      aria-label={t("Machine name, e.g. Cooling fan")}
                      placeholder={t("Machine name, e.g. Cooling fan")}
                      value={newName}
                      onChange={(event) => setNewName(event.target.value)}
                    />
                    <button
                      className="btn"
                      disabled={!canCreate || !newName.trim()}
                      onClick={() => addMachine(newName.trim())}
                    >
                      {t('Add asset')}
                    </button>
                  </div>
                  <p className="muted small">
                    Audio analysis and assessment records are processed securely in the hosted cloud workspace.
                  </p>
                </section>
              )}

              {machine && (
                <>
                  <section className="ac-asset-heading">
                    <div>
                      <div className="ac-page-eyebrow">{t("ACOUSTIC MONITORING")}</div>
                      <h2>{machine.name}</h2>
                      <p>
                        {'Live equipment monitoring · '}
                        {machine.baseline ? 'Normal sound saved' : 'Normal sound needed'}
                      </p>
                    </div>
                    <span className={`dash-status ${machine.baseline ? 'success' : 'warning'}`}>
                      {machine.baseline ? t('BASELINE AVAILABLE') : t('SETUP REQUIRED')}
                    </span>
                  </section>

                  {(state === 'listening' || state === 'analyzing' || state === 'uploading' || state === 'idle' || state === 'baseline-done') && (
                    <section className="ac-monitor-workspace">
                      <div className="ac-monitor-visual">
                        {state === 'listening' || state === 'analyzing' ? (
                          <Waterfall
                            analyser={analyser}
                            frozen={state === 'analyzing'}
                            height={250}
                          />
                        ) : (
                          <div className="stage-idle">
                            <div className="grid-floor" />
                          </div>
                        )}
                      </div>

                      <div className="ac-monitor-control">
                        {!canWrite && <p className="muted small" role="status">Read-only access. Ask your organisation administrator for staff access to record baselines or assessments.</p>}
                        <ListenButton
                          mode={mode}
                          progress={progress}
                          onClick={listen}
                          disabled={state === 'analyzing' || state === 'uploading' || uploading || !canWrite}
                        />

                        <label
                          className="btn ghost"
                          style={{ opacity: uploading || !canWrite ? 0.5 : 1, pointerEvents: uploading || !canWrite ? 'none' : 'auto' }}
                        >
                          {uploading ? 'Uploading audio…' : 'Import audio file'}
                          <input
                            type="file"
                            accept=".wav,.m4a,.mp3,.flac,.ogg,audio/wav,audio/mp4,audio/mpeg,audio/flac,audio/ogg"
                            onChange={importAudio}
                            disabled={uploading || !canWrite}
                            style={{ display: 'none' }}
                          />
                        </label>

                        <p className="hint">
                          {state === 'uploading'
                            ? 'Uploading recording to secure cloud storage and processing it…'
                            : state === 'analyzing'
                              ? 'Analyzing acoustic recording…'
                              : state === 'listening'
                              ? 'Recording in progress. Keep the device still and maintain a consistent distance.'
                              : state === 'baseline-done'
                                ? <>Normal sound reference saved. The equipment was running at about <b>{Math.round(machine.baseline.measures.rpm)} revolutions per minute</b>, with {machine.baseline.measures.blades} rotating blades detected. You can now check for changes.</>
                                : !machine.baseline
                                  ? 'Record the equipment while it is operating normally, or import an existing recording, to establish its baseline.'
                                  : 'Record equipment or import an audio file to compare its current sound with the established baseline.'}
                        </p>

                      </div>
                    </section>
                  )}

                  {err && <p className="error" role="alert">{err}</p>}

                  {machine && state === 'result' && res && (
                    <div className="result">
                      <section className="card center">
                        <HealthDial
                          value={res.fused.health}
                          label={VERDICT[res.fused.label]}
                          sub={`Confidence: ${Math.round(res.fused.confidence * 100)}%`}
                        />
                        <p className="muted small">Health score: 0 to 100. A higher score means the sound is closer to the equipment’s normal recording. Confidence shows how sure the system is about this result.</p>
                        <p className="report" id="report">
                          {llm?.text ?? res.report.text}
                        </p>
                        <p className="muted small">
                          {llm?.source ?? res.report.source}
                          {' · '}Analysis completed in {Math.round(res.timing.totalMs)} milliseconds
                          {llm?.error && (
                            <>. The optional report writer is unavailable, so the verified assessment summary is shown.</>
                          )}
                        </p>
                        <div className="row">
                          <button
                            id="again"
                            className="btn"
                            onClick={() => {
                              setState('idle')
                              setRes(null)
                            }}
                          >
                            Check again
                          </button>
                          <button
                            className="btn ghost"
                            onClick={rewrite}
                            disabled={llm?.busy}
                          >
                            {llm?.busy ? 'Writing…' : 'Generate report'}
                          </button>
                        </div>
                      </section>
                      <Evidence res={res} baseline={machine.baseline} />
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {tab === 'history' && (
            <div className="ac-page">
              <section className="ac-asset-heading">
                <div>
                  <div className="ac-page-eyebrow">{t("EQUIPMENT RECORDS")}</div>
                  <h2>{t('Monitoring history')}</h2>
                  <p>{t('Review monitoring results stored in your organisation’s cloud workspace.')}</p>
                </div>
              </section>

              <section className="card">
                <h3>{machine?.name ?? t('Selected asset')}</h3>
                <History
                  checks={checks}
                  canManage={canManageAssessments}
                  onRefresh={(includeArchived) => refreshHistory(mid, includeArchived)}
                />
              </section>

              <section className="card">
                <div className="ac-section-heading">
                  <div>
                    <div className="ac-page-eyebrow">{t("ASSET REGISTER")}</div>
                    <h3>{t('Registered equipment')}</h3>
                  </div>
                  <span className="dash-status info">{machines.length} {t('ASSETS')}</span>
                </div>

                {machines.length === 0 && (
                  <p className="dash-muted">{t('No equipment has been registered yet.')}</p>
                )}

                {machines.map((item) => (
                  <div key={item.id} className="mrow">
                    <span>
                      {item.name}
                    </span>
                    <span className="muted small">
                      {item.baseline
                        ? `Normal sound reference · ${Math.round(item.baseline.measures.rpm)} revolutions per minute`
                        : 'No baseline'}
                    </span>
                    {organizations.find((org) => org.id === item.organizationId)?.role === 'customer_admin' && (
                      <button
                        className="asset-delete-button"
                        onClick={() => removeMachine(item.id)}
                      >
                        Archive
                      </button>
                    )}
                  </div>
                ))}

                <div className="row">
                  <input
                    aria-label={t("New equipment name")}
                    placeholder={t("New equipment name")}
                    value={newName}
                    onChange={(event) => setNewName(event.target.value)}
                  />
                  <button
                    className="btn"
                    disabled={!canCreate || !newName.trim()}
                    onClick={() => addMachine(newName.trim())}
                  >
                    {t('Add asset')}
                  </button>
                </div>

              </section>
            </div>
          )}

          {tab === 'assets' && (
            <div className="ac-page">
              <section className="ac-asset-heading">
                <div>
                  <div className="ac-page-eyebrow">
                    {t('EQUIPMENT MANAGEMENT')}
                  </div>
                  <h2>{t('Asset register')}</h2>
                  <p>
                    {t('Register equipment, establish acoustic baselines and manage monitoring profiles.')}
                  </p>
                </div>

                <span className="dash-status info">
                  {machines.length} {t('ASSETS')}
                </span>
              </section>

              <section className="card">
                <div className="ac-section-heading">
                  <div>
                    <div className="ac-page-eyebrow">ORGANISATION</div>
                    <h3>Active organisation</h3>
                  </div>
                  <select aria-label={t("Active organisation")} value={organizationId} onChange={(event) => setOrganizationId(event.target.value)}>
                    {organizations.map((org) => <option key={org.id} value={org.id}>{org.name} · {org.role}</option>)}
                  </select>
                </div>
                {selectedOrganization?.role === 'viewer' && <p className="muted">Read-only access. You can view assets and history but cannot create or change equipment.</p>}
                <div className="legacy-migration-panel">
                  <div>
                    <strong>Import previous device records</strong>
                    <p className="muted">Move existing equipment profiles, saved baselines and summary history from this browser into your organisation’s cloud workspace. Original local records are kept as a backup.</p>
                    {migrationMessage && <p role="status" className="muted">{migrationMessage}</p>}
                  </div>
                  <button className="btn ghost" onClick={migrateLegacyData} disabled={!organizationId || !canCreate || migrationBusy || legacyMigrationDone}>
                    {migrationBusy ? 'Importing…' : legacyMigrationDone ? 'Device records imported' : 'Import device records'}
                  </button>
                </div>
                <div className="ac-section-heading">
                  <div>
                    <div className="ac-page-eyebrow">
                      {t('REGISTERED EQUIPMENT')}
                    </div>
                    <h3>{t('Equipment profiles')}</h3>
                  </div>
                </div>

                {machines.length === 0 ? (
                  <div className="ops-empty">
                    <h4>{t('No equipment registered')}</h4>
                    <p>
                      {t('Register your first machine to begin condition monitoring.')}
                    </p>
                  </div>
                ) : (
                  <div className="asset-register-list">
                    {machines.map((item) => (
                      <article
                        className="asset-register-item"
                        key={item.id}
                      >
                        <div className="asset-register-symbol">
                          ▦
                        </div>

                        <div className="asset-register-details">
                          <strong>{item.name}</strong>

                          <span>
                            Registered equipment
                          </span>

                          <small>
                            {item.baseline
                              ? `Normal sound saved · ${Math.round(item.baseline.measures.rpm)} revolutions per minute`
                              : t('Baseline not established')}
                          </small>
                        </div>

                        <span
                          className={`dash-status ${
                            item.baseline ? 'success' : 'warning'
                          }`}
                        >
                          {item.baseline
                            ? 'BASELINE AVAILABLE'
                            : 'SETUP REQUIRED'}
                        </span>

                        <div className="asset-register-actions">
                          <button
                            className="btn ghost"
                            onClick={() => {
                              setMid(item.id)
                              setOrganizationId(item.organizationId)
                              setState('idle')
                              setRes(null)
                              setErr(null)
                              navigate('listen')
                            }}
                          >
                            Monitor
                          </button>

                          {organizations.find((org) => org.id === item.organizationId)?.role === 'customer_admin' && (
                            <button
                              className="asset-delete-button"
                              onClick={() => removeMachine(item.id)}
                            >
                              Archive
                            </button>
                          )}
                        </div>
                      </article>
                    ))}
                  </div>
                )}
              </section>

              <section className="card">
                <div className="ac-page-eyebrow">
                  {t('NEW EQUIPMENT')}
                </div>

                <h3>{t('Register an asset')}</h3>

                <p className="muted">
                  {t('Create an equipment profile before recording its normal operating sound.')}
                </p>

                <div className="row">
                  <input
                    aria-label={t("Equipment name, e.g. Main drive motor")}
                    placeholder={t("Equipment name, e.g. Main drive motor")}
                    value={newName}
                    onChange={(event) => setNewName(event.target.value)}
                  />

                  <button
                    className="btn"
                    disabled={!canCreate || !newName.trim()}
                    onClick={() => addMachine(newName.trim())}
                  >
                    Register asset
                  </button>
                </div>

              </section>
            </div>
          )}
        </main>

        <footer className="ac-mobile-credit">
          Developed by <strong>Davitech</strong>
        </footer>
      </div>

      <div className="ac-mobile-navigation">
        <Navigation tab={tab} onNavigate={navigate} mobile t={t} />
      </div>
    </div>
  )
}

export default App
