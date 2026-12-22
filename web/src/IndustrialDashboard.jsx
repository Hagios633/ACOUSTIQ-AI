import React, { useMemo } from 'react'

function formatDate(value) {
  if (!value) return 'â€”'

  const date = new Date(value)

  if (Number.isNaN(date.getTime())) return 'â€”'

  return date.toLocaleString([], {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

function getCondition(value) {
  const health = Number(value)

  if (!Number.isFinite(health)) {
    return { label: 'Not available', status: 'neutral' }
  }

  if (health >= 80) {
    return { label: 'Healthy', status: 'success' }
  }

  if (health >= 60) {
    return { label: 'Monitor', status: 'warning' }
  }

  return { label: 'Review required', status: 'danger' }
}

function Metric({ label, value, description, symbol }) {
  return (
    <article className="ops-metric">
      <div className="ops-metric-top">
        <span>{label}</span>
        <span className="ops-metric-icon" aria-hidden="true">
          {symbol}
        </span>
      </div>

      <strong>{value}</strong>
      <small>{description}</small>
    </article>
  )
}

export default function IndustrialDashboard({
  machines = [],
  checks = [],
  onNavigate,
}) {
  const latestChecks = useMemo(
    () => [...checks].sort((a, b) => Number(b.ts) - Number(a.ts)),
    [checks],
  )

  const latest = latestChecks[0]

  const baselineReady = machines.filter(
    (machine) => Boolean(machine.baseline),
  ).length

  const pendingBaseline = machines.length - baselineReady

  const condition = latest
    ? getCondition(latest.health)
    : { label: 'No assessment', status: 'neutral' }

  return (
    <div className="ops-dashboard">

      <section className="ops-welcome">
        <div className="ops-welcome-copy">
          <div className="ac-page-eyebrow">
            INDUSTRIAL CONDITION MONITORING
          </div>

          <h2>Operations overview</h2>

          <p>
            Monitor equipment acoustics, review condition assessments
            and maintain a structured record of changes across your
            registered equipment.
          </p>
        </div>

        <div className="ops-welcome-actions">
          <button
            className="ops-button secondary"
            onClick={() => onNavigate('assets')}
          >
            Asset register
          </button>

          <button
            className="ops-button primary"
            onClick={() => onNavigate('listen')}
          >
            Open acoustic monitor
          </button>
        </div>
      </section>

      <section className="ops-metrics">
        <Metric
          label="Registered assets"
          value={machines.length}
          description="Equipment profiles"
          symbol="â–¦"
        />

        <Metric
          label="Baselines established"
          value={baselineReady}
          description="Equipment ready for comparison"
          symbol="âŒ"
        />

        <Metric
          label="Pending setup"
          value={pendingBaseline}
          description="Equipment requiring a baseline"
          symbol="â—·"
        />

        <Metric
          label="Available records"
          value={latestChecks.length}
          description="Records for the selected asset"
          symbol="â–¤"
        />
      </section>

      <section className="ops-main-grid">

        <article className="ops-panel">
          <div className="ops-panel-heading">
            <div>
              <div className="ac-page-eyebrow">
                LATEST RECORDED RESULT
              </div>
              <h3>Assessment activity</h3>
            </div>

            <button
              className="ops-text-button"
              onClick={() => onNavigate('history')}
            >
              View history â†’
            </button>
          </div>

          {latest ? (
            <div className="ops-latest-content">

              <div className="ops-result-heading">
                <div>
                  <span className="ops-muted">
                    Latest acoustic assessment
                  </span>

                  <h4>{latest.label || 'Assessment completed'}</h4>
                </div>

                <span className={`ops-status ${condition.status}`}>
                  {condition.label}
                </span>
              </div>

              <div className="ops-result-details">
                <div>
                  <span>Condition index</span>
                  <strong>
                    {Number.isFinite(Number(latest.health))
                      ? `${Math.round(Number(latest.health))}%`
                      : 'â€”'}
                  </strong>
                </div>

                <div>
                  <span>Confidence</span>
                  <strong>
                    {Number.isFinite(Number(latest.confidence))
                      ? `${Math.round(Number(latest.confidence) * 100)}%`
                      : 'â€”'}
                  </strong>
                </div>

                <div>
                  <span>Recorded</span>
                  <strong>{formatDate(latest.ts)}</strong>
                </div>
              </div>

              <p className="ops-disclaimer">
                This is an acoustic assessment result. Interpret it
                alongside engineering inspection and other relevant
                condition-monitoring evidence.
              </p>
            </div>
          ) : (
            <div className="ops-empty">
              <span className="ops-empty-icon">â–¤</span>
              <h4>No assessment records yet</h4>
              <p>
                Complete an acoustic assessment to display the
                recorded result here.
              </p>

              <button
                className="ops-button primary"
                onClick={() => onNavigate('listen')}
              >
                Start acoustic monitoring
              </button>
            </div>
          )}
        </article>

        <article className="ops-panel">
          <div className="ops-panel-heading">
            <div>
              <div className="ac-page-eyebrow">EQUIPMENT</div>
              <h3>Registered assets</h3>
            </div>

            <button
              className="ops-text-button"
              onClick={() => onNavigate('assets')}
            >
              View all â†’
            </button>
          </div>

          {machines.length > 0 ? (
            <div className="ops-asset-list">
              {machines.slice(0, 5).map((machine) => (
                <div className="ops-asset-row" key={machine.id}>
                  <span className="ops-asset-icon">â–¦</span>

                  <div className="ops-asset-info">
                    <strong>{machine.name}</strong>
                    <small>
                      {machine.demo
                        ? 'Demonstration equipment'
                        : 'Registered equipment'}
                    </small>
                  </div>

                  <span
                    className={`ops-status ${
                      machine.baseline ? 'success' : 'warning'
                    }`}
                  >
                    {machine.baseline ? 'Ready' : 'Setup needed'}
                  </span>
                </div>
              ))}

              {machines.length > 5 && (
                <p className="ops-muted ops-more">
                  Showing 5 of {machines.length} registered assets.
                </p>
              )}
            </div>
          ) : (
            <div className="ops-empty compact">
              <h4>No equipment registered</h4>
              <p>
                Create an equipment profile to begin monitoring.
              </p>

              <button
                className="ops-button primary"
                onClick={() => onNavigate('assets')}
              >
                Register equipment
              </button>
            </div>
          )}
        </article>
      </section>

            <section className="ops-visual-gallery" aria-label="Industrial equipment gallery">
        <div className="ops-gallery-heading">
          <div>
            <div className="ac-page-eyebrow">INDUSTRIAL EQUIPMENT</div>
            <h3>Acoustic condition monitoring</h3>
          </div>
          <span>Equipment insights</span>
        </div>

        <div className="ops-gallery-grid">
          <article className="ops-gallery-card">
            <img
              src="/images/acoustiq-overview/motor-monitoring-primary.png"
              alt="Industrial electric motor for acoustic condition monitoring"
              loading="lazy"
            />
            <div className="ops-gallery-caption">
              <span>MOTOR SYSTEMS</span>
              <strong>Electric motor monitoring</strong>
            </div>
          </article>

          <article className="ops-gallery-card">
            <img
              src="/images/acoustiq-overview/motor-monitoring-secondary.png"
              alt="Industrial motor machinery"
              loading="lazy"
            />
            <div className="ops-gallery-caption">
              <span>ROTATING EQUIPMENT</span>
              <strong>Machine sound analysis</strong>
            </div>
          </article>

          <article className="ops-gallery-card">
            <img
              src="/images/acoustiq-overview/bearing-monitoring-primary.png"
              alt="Precision industrial bearing assembly"
              loading="lazy"
            />
            <div className="ops-gallery-caption">
              <span>BEARING SYSTEMS</span>
              <strong>Bearing condition monitoring</strong>
            </div>
          </article>

          <article className="ops-gallery-card">
            <img
              src="/images/acoustiq-overview/bearing-monitoring-secondary.png"
              alt="Industrial precision mechanical bearing"
              loading="lazy"
            />
            <div className="ops-gallery-caption">
              <span>MECHANICAL COMPONENTS</span>
              <strong>Precision rotating components</strong>
            </div>
          </article>
        </div>
      </section>

      <footer className="ops-footnote">
        ACOUSTIQ AI Â· Industrial Intelligence &amp; Acoustic Condition Monitoring
      </footer>
    </div>
  )
}
