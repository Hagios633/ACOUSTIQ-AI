import React, { useMemo, useEffect} from 'react'
import { supabase } from './admin/supabase.js'

function formatDate(value) {
  if (!value) return '—'

  const date = new Date(value)

  if (Number.isNaN(date.getTime())) return '—'

  return date.toLocaleString([], {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

const VERDICT_LABELS = {
  healthy: 'No unusual change',
  imbalance: 'Fan imbalance',
  misalignment: 'Parts out of line',
  looseness: 'Loose parts',
  bearing: 'Possible bearing wear',
  airflow: 'Restricted airflow',
  anomaly: 'Unusual sound pattern',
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

function MetricIcon({ name }) {
  const paths = {
    assets: <><path d="M4 7.5 12 3l8 4.5v9L12 21l-8-4.5z"/><path d="m4 7.5 8 4.7 8-4.7M12 12.2V21"/></>,
    baseline: <><path d="M4 19V5M4 19h16"/><path d="m7 15 3-4 3 2 5-7"/></>,
    pending: <><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></>,
    records: <><path d="M6 3h9l4 4v14H6z"/><path d="M14 3v5h5M9 13h7M9 17h7"/></>,
  }
  return <svg viewBox="0 0 24 24" aria-hidden="true"><g fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">{paths[name]}</g></svg>
}

function Metric({ label, value, description, symbol }) {
  return (
    <article className="ops-metric">
      <div className="ops-metric-top">
        <span>{label}</span>
        <span className="ops-metric-icon" aria-hidden="true">
          <MetricIcon name={symbol} />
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
  t = (value) => value,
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

  // Shared dashboard images are managed centrally by Platform Owners in Admin Portal.
  // Customer workspaces only read the shared image manifest; no local upload controls.
  useEffect(() => {
    let active = true;
    const imageKeys = {
      hero: "overview-hero",
      motor: "overview-motor",
      roller: "overview-roller",
      rotating: "overview-rotating",
      bearing: "overview-bearing",
    };

    async function applySharedImages() {
      const { data, error } = await supabase
        .from("shared_dashboard_assets")
        .select("asset_key, storage_path")
        .in("asset_key", Object.values(imageKeys));

      if (error) {
        console.error("ACOUSTIQ shared Overview images:", error);
        return;
      }
      if (!active) return;

      const assets = new Map((data || []).map((item) => [item.asset_key, item.storage_path]));
      Object.entries(imageKeys).forEach(([key, assetKey]) => {
        const image = document.querySelector(`[data-acoustiq-image-key="${key}"]`);
        const path = assets.get(assetKey);
        if (image && path) {
          image.src = supabase.storage
            .from("acoustiq-shared-assets")
            .getPublicUrl(path).data.publicUrl;
        }
      });
    }

    applySharedImages();
    return () => { active = false; };
  }, []);

return (
    <div className="ops-dashboard">



      <section className="ops-hero-layout" aria-label="ACOUSTIQ AI industrial acoustic monitoring">
        <div className="ops-hero-copy">
          <span className="ops-hero-eyebrow">{t("INDUSTRIAL INTELLIGENCE")}</span>
          <h2>{t("Hear the machine.")}<br />{t("Understand its condition.")}</h2>
          <p>{t("Advanced acoustic condition monitoring for industrial motors, pumps, fans and rotating equipment.")}</p>
          <div className="ops-hero-note">
            <span className="ops-hero-note-dot"></span>
            {t("Engineering-led acoustic assessment")}
          </div>
        </div>
        <section className="ops-hero-visual" aria-label="Industrial motor monitoring">
          <img
            src="/images/acoustiq-overview/motor-monitoring-primary.png"
            data-acoustiq-image-key="hero"
            alt={t("Industrial electric motor for acoustic condition monitoring")}
            fetchPriority="high"
          />
        </section>
      </section>

      <section className="ops-metrics">
        <Metric
          label={t("Registered assets")}
          value={machines.length}
          description={t("Equipment profiles")}
          symbol="assets"
        />

        <Metric
          label={t("Normal sound references saved")}
          value={baselineReady}
          description={t("Equipment ready for sound checks")}
          symbol="baseline"
        />

        <Metric
          label={t("Pending setup")}
          value={pendingBaseline}
          description={t("Equipment needing a normal sound recording")}
          symbol="pending"
        />

        <Metric
          label={t("Available records")}
          value={latestChecks.length}
          description={t("Records for the selected asset")}
          symbol="records"
        />
      </section>

      <section className="ops-main-grid">

        <article className="ops-panel">
          <div className="ops-panel-heading">
            <div>
              <div className="ac-page-eyebrow">
                LATEST RECORDED RESULT
              </div>
              <h3>{t("Assessment activity")}</h3>
            </div>

            <button
              className="ops-text-button"
              onClick={() => onNavigate('history')}
            >
              {t("View history")} →
            </button>
          </div>

          {latest ? (
            <div className="ops-latest-content">

              <div className="ops-result-heading">
                <div>
                  <span className="ops-muted">
                    {t("Latest acoustic assessment")}
                  </span>

                  <h4>{VERDICT_LABELS[latest.label] || latest.label || 'Assessment completed'}</h4>
                </div>

                <span className={`ops-status ${condition.status}`}>
                  {t(condition.label)}
                </span>
              </div>

              <div className="ops-result-details">
                <div>
                  <span>{t("Equipment health score")}</span>
                  <strong>
                    {Number.isFinite(Number(latest.health))
                      ? `${Math.round(Number(latest.health))}%`
                      : '—'}
                  </strong>
                </div>

                <div>
                  <span>{t("System confidence (how sure it is)")}</span>
                  <strong>
                    {Number.isFinite(Number(latest.confidence))
                      ? `${Math.round(Number(latest.confidence) * 100)}%`
                      : '—'}
                  </strong>
                </div>

                <div>
                  <span>{t("Recorded")}</span>
                  <strong>{formatDate(latest.ts)}</strong>
                </div>
              </div>
              <p className="ops-muted">A higher health score means the sound is closer to the normal recording. Confidence indicates how sure the system is about the result.</p>

              <p className="ops-disclaimer">
                This result is based on the equipment’s sound. Confirm important findings with a physical inspection and other maintenance checks.</p>
            </div>
          ) : (
            <div className="ops-empty">
              <span className="ops-empty-icon"><MetricIcon name="records" /></span>
              <h4>{t("No assessment records yet")}</h4>
              <p>
                {t("Complete an acoustic assessment to display the recorded result here.")}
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
              <div className="ac-page-eyebrow">{t("EQUIPMENT")}</div>
              <h3>{t("Registered assets")}</h3>
            </div>

            <button
              className="ops-text-button"
              onClick={() => onNavigate('assets')}
            >
              {t("View all")} →
            </button>
          </div>

          {machines.length > 0 ? (
            <div className="ops-asset-list">
              {machines.slice(0, 5).map((machine) => (
                <div className="ops-asset-row" key={machine.id}>
                  <span className="ops-asset-icon"><MetricIcon name="assets" /></span>

                  <div className="ops-asset-info">
                    <strong>{machine.name}</strong>
                    <small>
                      {t('Registered equipment')}
                    </small>
                  </div>

                  <span
                    className={`ops-status ${
                      machine.baseline ? 'success' : 'warning'
                    }`}
                  >
                    {machine.baseline ? t('Ready') : t('Setup needed')}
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
              <h4>{t("No equipment registered")}</h4>
              <p>
                {t("Create an equipment profile to begin monitoring.")}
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

            <section className="ops-visual-gallery" aria-label={t("INDUSTRIAL EQUIPMENT")}>
        <div className="ops-gallery-heading">
          <div>
            <div className="ac-page-eyebrow">{t("INDUSTRIAL EQUIPMENT")}</div>
            <h3>{t("Acoustic condition monitoring")}</h3>
          </div>
          <span>{t("Equipment insights")}</span>
        </div>

        <div className="ops-gallery-grid">
          <article className="ops-gallery-card">
            <img
              src="/images/acoustiq-overview/motor-monitoring-primary.png"
              data-acoustiq-image-key="motor"
              alt="Industrial electric motor"
              loading="lazy"
            />
            <div className="ops-gallery-caption">
              <span>{t("MOTOR SYSTEMS")}</span>
              <strong>{t("Electric motor monitoring")}</strong>
            </div>
          </article>

          <article className="ops-gallery-card">
            <img
              src="/images/acoustiq-overview/roller.jpg"
              data-acoustiq-image-key="roller"
              alt="Opened industrial roller machine with exposed rollers"
              loading="lazy"
            />
            <div className="ops-gallery-caption">
              <span>{t("ROLLER MILL SYSTEMS")}</span>
              <strong>{t("Roller machine monitoring")}</strong>
            </div>
          </article>

          <article className="ops-gallery-card">
            <img
              src="/images/acoustiq-overview/motor2.jpg"
              data-acoustiq-image-key="rotating"
              alt="Industrial electric motor machinery"
              loading="lazy"
            />
            <div className="ops-gallery-caption">
              <span>{t("ROTATING EQUIPMENT")}</span>
              <strong>{t("Machine sound analysis")}</strong>
            </div>
          </article>
          <article className="ops-gallery-card">
            <img
              src="/images/acoustiq-overview/bearing-monitoring-primary.png"
              data-acoustiq-image-key="bearing"
              alt="Precision industrial bearing assembly"
              loading="lazy"
            />
            <div className="ops-gallery-caption">
              <span>{t("BEARING SYSTEMS")}</span>
              <strong>{t("Bearing condition monitoring")}</strong>
            </div>
          </article>
        </div>
      </section>

      <footer className="ops-footnote">
        ACOUSTIQ AI · {t("Industrial Intelligence & Acoustic Condition Monitoring")}
      </footer>
    </div>
  )
}
