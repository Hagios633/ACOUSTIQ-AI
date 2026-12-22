import { useCallback, useEffect, useRef, useState } from 'react'
import Waterfall from './components/Waterfall.jsx'
import HealthDial, { bandColor } from './components/HealthDial.jsx'
import SpectrumPlot from './components/SpectrumPlot.jsx'
import History from './components/History.jsx'
import { listenFile, listenMic } from './audio/capture.js'
import { makeBaseline, runCheck } from './pipeline.js'
import { addCheck, deleteMachine, listMachines, machineHistory, saveMachine } from './store/db.js'
import { llmReport } from './dsp/report.js'
import { loadModel } from './ml/ae.js'
import PrototypePanel from './PrototypePanel.jsx'
import IndustrialDashboard from './IndustrialDashboard.jsx'

const SECONDS = 10

const DEMO = [
  { id: 'healthy', label: 'Normal' },
  { id: 'imbalance', label: 'Coin on a blade' },
  { id: 'looseness', label: 'Loose screw' },
  { id: 'blocked', label: 'Airflow blocked' },
  { id: 'bearing', label: 'Worn bearing' },
  { id: 'misalignment', label: 'Bent shaft' },
]

const VERDICT = {
  healthy: 'Healthy',
  imbalance: 'Imbalance',
  misalignment: 'Misalignment',
  looseness: 'Looseness',
  bearing: 'Bearing wear',
  airflow: 'Airflow blocked',
  anomaly: 'Abnormal sound',
}

const NAVIGATION = [
  { id: 'dashboard', label: 'Overview', icon: '◫', group: 'WORKSPACE' },  { id: 'workflow', label: 'Monitoring Workflow', icon: '?', group: 'MONITORING' },

  { id: 'listen', label: 'Acoustic Monitor', icon: '◉', group: 'MONITORING' },
  { id: 'prototype', label: 'Motor Intelligence', icon: '⌁', group: 'INTELLIGENCE' },
  { id: 'history', label: 'Assessment History', icon: '▤', group: 'RECORDS' },
  { id: 'assets', label: 'Asset Register', icon: '▦', group: 'RECORDS' },
]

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
              ? 'Baseline'
              : 'Listen'}
        </b>
      </span>
    </button>
  )
}

function Evidence({ res, baseline }) {
  const top = res.rules[0]

  return (
    <section className="card">
      <h3>Evidence</h3>
      <div className="rules">
        {res.rules.map((rule) => (
          <div key={rule.id} className="rule">
            <span>{rule.name}</span>
            <div className="bar">
              <i
                style={{
                  width: `${Math.max(2, rule.severity * 100)}%`,
                  background:
                    rule.severity >= 0.5
                      ? 'var(--bad)'
                      : rule.severity > 0.2
                        ? 'var(--warn)'
                        : 'var(--ok)',
                }}
              />
            </div>
            <span className="mono">{Math.round(rule.severity * 100)}%</span>
          </div>
        ))}
      </div>

      {top && (
        <table className="ev">
          <thead>
            <tr>
              <th>{top.name}: measured</th>
              <th>Now</th>
              <th>Baseline</th>
            </tr>
          </thead>
          <tbody>
            {top.evidence.map(([name, now, base, unit]) => (
              <tr key={name}>
                <td>{name}</td>
                <td className="mono">
                  {unit === 'dB' && base === 0 && now > 0 ? '+' : ''}
                  {fmt(now)}
                  {unit && unit !== 'count' && unit !== 'ratio' ? ` ${unit}` : ''}
                </td>
                <td className="mono muted">
                  {base === 0 && (unit === 'dB' || unit === '%')
                    ? '0'
                    : fmt(base)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <h4>
        Envelope spectrum{' '}
        <span className="muted">
          · shaft orders of {fmt(res.measures.f1_hz)} Hz (
          {Math.round(res.measures.rpm)} RPM)
        </span>
      </h4>
      <SpectrumPlot
        env={res.spectra.env}
        baseEnv={baseline.env}
        f1={res.measures.f1_hz}
      />
      <p className="legend">
        <i className="sw now" /> now <i className="sw base" /> baseline
      </p>
    </section>
  )
}

function Navigation({ tab, onNavigate, mobile = false }) {
  return (
    <nav className={mobile ? 'ac-mobile-nav' : 'ac-sidebar-nav'}>
      {!mobile && <div className="ac-nav-label">WORKSPACE</div>}
      {NAVIGATION.map((item) => (
        <button
          key={item.id}
          type="button"
          className={`ac-nav-item ${tab === item.id ? 'active' : ''}`}
          onClick={() => onNavigate(item.id)}
          aria-current={tab === item.id ? 'page' : undefined}
        >
          <span className="ac-nav-icon" aria-hidden="true">{item.icon}</span>
          <span>{item.label}</span>
          {tab === item.id && <span className="ac-nav-indicator" />}
        </button>
      ))}
    </nav>
  )
}

function App() {
  const [machines, setMachines] = useState([])
  const [mid, setMid] = useState(null)
  const [tab, setTab] = useState('dashboard')
  const [state, setState] = useState('idle')
  const [progress, setProgress] = useState(0)
  const [analyser, setAnalyser] = useState(null)
  const [res, setRes] = useState(null)
  const [demoCond, setDemoCond] = useState('healthy')
  const [checks, setChecks] = useState([])
  const [err, setErr] = useState(null)
  const [newName, setNewName] = useState('')
  const [llm, setLlm] = useState(null)
  const session = useRef(null)

  const machine = machines.find((item) => item.id === mid)

  const refresh = useCallback(async () => {
    const items = (await listMachines()).sort(
      (a, b) => a.created - b.created,
    )
    setMachines(items)
    setMid((current) => current ?? items[0]?.id ?? null)
  }, [])

  useEffect(() => {
    refresh()
    loadModel().catch(() => {})
  }, [refresh])

  useEffect(() => {
    if (mid) machineHistory(mid).then(setChecks)
    else setChecks([])
  }, [mid, res])

  const navigate = (nextTab) => {
    setTab(nextTab)
    setErr(null)
  }

  const addMachine = async (name, demo = false) => {
    const item = {
      id: crypto.randomUUID(),
      name: name || 'My machine',
      demo,
      created: Date.now(),
      baseline: null,
    }

    await saveMachine(item)
    await refresh()
    setMid(item.id)
    setState('idle')
    setRes(null)
    setNewName('')
    setTab('listen')
  }

  const listen = async () => {
    if (!machine || state === 'listening' || state === 'analyzing') return

    setErr(null)
    setRes(null)
    setLlm(null)
    setProgress(0)

    const isBaseline = !machine.baseline

    try {
      const source = machine.demo
        ? await listenFile(
            `${import.meta.env.BASE_URL}demo/${isBaseline ? 'baseline' : demoCond}.wav`,
            SECONDS,
            setProgress,
          )
        : await listenMic(SECONDS, setProgress)

      session.current = source
      setAnalyser(source.analyser)
      setState('listening')

      const audio = await source.done
      setState('analyzing')
      await new Promise((resolve) => setTimeout(resolve, 30))

      if (isBaseline) {
        const baseline = await makeBaseline(audio)
        await saveMachine({ ...machine, baseline })
        await refresh()
        setState('baseline-done')
      } else {
        const result = await runCheck(audio, machine)

        await addCheck({
          machineId: machine.id,
          ts: result.ts,
          health: result.fused.health,
          label: result.fused.label,
          confidence: result.fused.confidence,
          demo: machine.demo ? demoCond : null,
        })

        setRes(result)
        setState('result')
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
    await deleteMachine(id)
    if (mid === id) {
      setMid(null)
      setState('idle')
      setRes(null)
    }
    await refresh()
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
    prototype: 'Motor Intelligence',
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

        <Navigation tab={tab} onNavigate={navigate} />

        <div className="ac-sidebar-bottom">
          <div className="ac-platform-status">
            <span className="ac-status-indicator" />
            <div>
              <strong>Local platform</strong>
              <small>Processing environment</small>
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
            <h1>{pageTitle}</h1>
          </div>

          <div className="ac-topbar-actions">
            <div className="ac-platform-chip">
              <span className="ac-status-indicator" />
              Local processing
            </div>

            {machines.length > 0 && (
              <label className="ac-asset-selector">
                <span>ACTIVE ASSET</span>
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
                  {machines.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}{item.demo ? ' (demo rig)' : ''}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
        </header>

        <main className="ac-content">
          {tab === 'dashboard' && (
            <IndustrialDashboard
              machines={machines}
              checks={checks}
              onNavigate={navigate}
            />
          )}


                {tab === 'workflow' && (


                  <div className="ac-page workflow-page">


                    <section className="workflow-intro">


                      <span className="workflow-eyebrow">OPERATING PROCEDURE</span>


                      <h2>Monitoring Workflow</h2>


                      <p>Follow these four stages to register equipment, establish a reference recording, assess its acoustic condition and retain results for future review.</p>


                    </section>


          


                    <section className="workflow-steps" aria-label="Monitoring workflow stages">


                      <article className="workflow-step">


                        <div className="workflow-step-number">01</div>


                        <div className="workflow-step-content">


                          <span className="workflow-stage-label">ASSET SETUP</span>


                          <h3>Register Equipment</h3>


                          <p>Add the motor, pump or fan you intend to monitor. Select the correct asset before recording.</p>


                          <button type="button" className="workflow-action" onClick={() => navigate('assets')}>Open Asset Register ?</button>


                        </div>


                      </article>


          


                      <article className="workflow-step">


                        <div className="workflow-step-number">02</div>


                        <div className="workflow-step-content">


                          <span className="workflow-stage-label">REFERENCE RECORDING</span>


                          <h3>Establish Baseline</h3>


                          <p>Record the equipment under normal, representative operating conditions. Keep recording distance, operating load and measurement conditions consistent during future recordings.</p>


                          <button type="button" className="workflow-action" onClick={() => navigate('listen')}>Open Acoustic Monitor ?</button>


                        </div>


                      </article>


          


                      <article className="workflow-step">


                        <div className="workflow-step-number">03</div>


                        <div className="workflow-step-content">


                          <span className="workflow-stage-label">CONDITION ASSESSMENT</span>


                          <h3>Run Assessment</h3>


                          <p>Capture a new recording using Acoustic Monitor. Use Motor Intelligence to examine motor acoustic characteristics and review available assessment evidence. Treat findings as engineering support, not a substitute for physical inspection.</p>


                          <div className="workflow-actions">


                            <button type="button" className="workflow-action" onClick={() => navigate('listen')}>Record Sound ?</button>


                            <button type="button" className="workflow-action secondary" onClick={() => navigate('prototype')}>Motor Intelligence ?</button>


                          </div>


                        </div>


                      </article>


          


                      <article className="workflow-step">


                        <div className="workflow-step-number">04</div>


                        <div className="workflow-step-content">


                          <span className="workflow-stage-label">REVIEW & RECORDS</span>


                          <h3>Review and Retain</h3>


                          <p>Review assessment evidence and available equipment history. Retain results so future monitoring can be compared with previous observations.</p>


                          <button type="button" className="workflow-action" onClick={() => navigate('history')}>Open Assessment History ?</button>


                        </div>


                      </article>


                    </section>


          


                    <div className="workflow-note">


                      <strong>Monitoring discipline</strong>


                      <p>Consistent recording conditions improve the usefulness of comparisons. Investigate unusual findings with appropriate maintenance checks before making equipment decisions.</p>


                    </div>


                  </div>


                )}


          

          {tab === 'listen' && (
            <div className="ac-page">
              {!machine && (
                <section className="card onboard">
                  <div className="ac-page-eyebrow">ASSET SETUP</div>
                  <h2>Start monitoring your equipment</h2>
                  <p>
                    Create an asset profile to establish its normal acoustic
                    baseline and monitor changes over time.
                  </p>
                  <div className="row">
                    <input
                      id="name"
                      placeholder="Machine name, e.g. Cooling fan"
                      value={newName}
                      onChange={(event) => setNewName(event.target.value)}
                    />
                    <button
                      className="btn"
                      onClick={() => addMachine(newName)}
                    >
                      Add asset
                    </button>
                  </div>
                  <button
                    id="demo"
                    className="btn ghost"
                    onClick={() => addMachine('Table fan', true)}
                  >
                    Explore demo equipment
                  </button>
                  <p className="muted small">
                    Acoustic monitoring is processed locally on this device.
                  </p>
                </section>
              )}

              {machine && (
                <>
                  <section className="ac-asset-heading">
                    <div>
                      <div className="ac-page-eyebrow">ACOUSTIC MONITORING</div>
                      <h2>{machine.name}</h2>
                      <p>
                        {machine.demo
                          ? 'Demonstration equipment'
                          : 'Live equipment monitoring'}
                        {' · '}
                        {machine.baseline ? 'Baseline established' : 'Baseline required'}
                      </p>
                    </div>
                    <span className={`dash-status ${machine.baseline ? 'success' : 'warning'}`}>
                      {machine.baseline ? 'BASELINE AVAILABLE' : 'SETUP REQUIRED'}
                    </span>
                  </section>

                  {(state === 'listening' || state === 'analyzing' || state === 'idle' || state === 'baseline-done') && (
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
                        <ListenButton
                          mode={mode}
                          progress={progress}
                          onClick={listen}
                          disabled={state === 'analyzing'}
                        />

                        <p className="hint">
                          {state === 'analyzing'
                            ? 'Analyzing acoustic recording…'
                            : state === 'listening'
                              ? 'Recording in progress. Keep the device still and maintain a consistent distance.'
                              : state === 'baseline-done'
                                ? <>Baseline saved: <b>{Math.round(machine.baseline.measures.rpm)} RPM</b>, {machine.baseline.measures.blades} blades detected. You can now run an assessment.</>
                                : !machine.baseline
                                  ? 'Record the equipment while it is operating normally to establish its baseline.'
                                  : 'Start a recording to compare the current sound with the established baseline.'}
                        </p>

                        {machine.demo && machine.baseline && state !== 'listening' && state !== 'analyzing' && (
                          <div className="chips" role="radiogroup" aria-label="Demo condition">
                            {DEMO.map((item) => (
                              <button
                                key={item.id}
                                type="button"
                                className={`chip ${demoCond === item.id ? 'sel' : ''}`}
                                onClick={() => setDemoCond(item.id)}
                                role="radio"
                                aria-checked={demoCond === item.id}
                              >
                                {item.label}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    </section>
                  )}

                  {err && <p className="error">{err}</p>}

                  {machine && state === 'result' && res && (
                    <div className="result">
                      <section className="card center">
                        <HealthDial
                          value={res.fused.health}
                          label={VERDICT[res.fused.label]}
                          sub={`confidence ${Math.round(res.fused.confidence * 100)}%`}
                        />
                        <p className="report" id="report">
                          {llm?.text ?? res.report.text}
                        </p>
                        <p className="muted small">
                          {llm?.source ?? res.report.source}
                          {' · '}Analyzed in {Math.round(res.timing.totalMs)} ms on this device
                          {llm?.error && (
                            <>. LLM unavailable ({llm.error}). Showing the on-device report.</>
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

          {tab === 'prototype' && <PrototypePanel />}

          {tab === 'history' && (
            <div className="ac-page">
              <section className="ac-asset-heading">
                <div>
                  <div className="ac-page-eyebrow">EQUIPMENT RECORDS</div>
                  <h2>Monitoring history</h2>
                  <p>Review recorded on-device acoustic monitoring results.</p>
                </div>
              </section>

              <section className="card">
                <h3>{machine?.name ?? 'Selected asset'}</h3>
                <History checks={checks} />
              </section>

              <section className="card">
                <div className="ac-section-heading">
                  <div>
                    <div className="ac-page-eyebrow">ASSET REGISTER</div>
                    <h3>Registered equipment</h3>
                  </div>
                  <span className="dash-status info">{machines.length} ASSETS</span>
                </div>

                {machines.length === 0 && (
                  <p className="dash-muted">No equipment has been registered yet.</p>
                )}

                {machines.map((item) => (
                  <div key={item.id} className="mrow">
                    <span>
                      {item.name}
                      {item.demo && <span className="tag">demo</span>}
                    </span>
                    <span className="muted small">
                      {item.baseline
                        ? `${Math.round(item.baseline.measures.rpm)} RPM baseline`
                        : 'No baseline'}
                    </span>
                    <button
                      className="link"
                      onClick={() => removeMachine(item.id)}
                    >
                      Remove
                    </button>
                  </div>
                ))}

                <div className="row">
                  <input
                    placeholder="New equipment name"
                    value={newName}
                    onChange={(event) => setNewName(event.target.value)}
                  />
                  <button
                    className="btn"
                    onClick={() => addMachine(newName)}
                  >
                    Add asset
                  </button>
                </div>

                {!machines.some((item) => item.demo) && (
                  <button
                    className="btn ghost"
                    onClick={() => addMachine('Table fan', true)}
                  >
                    Add demo equipment
                  </button>
                )}
              </section>
            </div>
          )}

          {tab === 'assets' && (
            <div className="ac-page">
              <section className="ac-asset-heading">
                <div>
                  <div className="ac-page-eyebrow">
                    EQUIPMENT MANAGEMENT
                  </div>
                  <h2>Asset register</h2>
                  <p>
                    Register equipment, establish acoustic baselines
                    and manage monitoring profiles.
                  </p>
                </div>

                <span className="dash-status info">
                  {machines.length} ASSETS
                </span>
              </section>

              <section className="card">
                <div className="ac-section-heading">
                  <div>
                    <div className="ac-page-eyebrow">
                      REGISTERED EQUIPMENT
                    </div>
                    <h3>Equipment profiles</h3>
                  </div>
                </div>

                {machines.length === 0 ? (
                  <div className="ops-empty">
                    <h4>No equipment registered</h4>
                    <p>
                      Register your first machine to begin condition monitoring.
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
                            {item.demo
                              ? 'Demonstration equipment'
                              : 'Registered equipment'}
                          </span>

                          <small>
                            {item.baseline
                              ? `Baseline established · ${Math.round(item.baseline.measures.rpm)} RPM`
                              : 'Baseline not established'}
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
                              setState('idle')
                              setRes(null)
                              setErr(null)
                              navigate('listen')
                            }}
                          >
                            Monitor
                          </button>

                          <button
                            className="link"
                            onClick={() => removeMachine(item.id)}
                          >
                            Remove
                          </button>
                        </div>
                      </article>
                    ))}
                  </div>
                )}
              </section>

              <section className="card">
                <div className="ac-page-eyebrow">
                  NEW EQUIPMENT
                </div>

                <h3>Register an asset</h3>

                <p className="muted">
                  Create an equipment profile before recording its
                  normal operating sound.
                </p>

                <div className="row">
                  <input
                    placeholder="Equipment name, e.g. Main drive motor"
                    value={newName}
                    onChange={(event) => setNewName(event.target.value)}
                  />

                  <button
                    className="btn"
                    disabled={!newName.trim()}
                    onClick={() => addMachine(newName.trim())}
                  >
                    Register asset
                  </button>
                </div>

                {!machines.some((item) => item.demo) && (
                  <button
                    className="btn ghost"
                    onClick={() => addMachine('Table fan', true)}
                  >
                    Add demo equipment
                  </button>
                )}
              </section>
            </div>
          )}
        </main>

        <footer className="ac-mobile-credit">
          Developed by <strong>Davitech</strong>
        </footer>
      </div>

      <div className="ac-mobile-navigation">
        <Navigation tab={tab} onNavigate={navigate} mobile />
      </div>
    </div>
  )
}

export default App

