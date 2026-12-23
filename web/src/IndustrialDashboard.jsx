import React, { useMemo, useEffect} from 'react'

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

    // ACOUSTIQ_OVERVIEW_IMAGE_MANAGER_V1
  useEffect(() => {
    const selector = '.ops-hero-visual img, .ops-visual-gallery .ops-gallery-card img';
    const databaseName = 'acoustiq-overview-images';
    const storeName = 'imageOverrides';
    let disposed = false;
    let observer;
    const objectUrls = new Map();
    const cleanups = [];

    const openDatabase = () => new Promise((resolve, reject) => {
      const request = window.indexedDB.open(databaseName, 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(storeName)) db.createObjectStore(storeName);
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error('Could not open image storage.'));
    });

    const readImage = async (db, key) => new Promise((resolve, reject) => {
      const request = db.transaction(storeName, 'readonly').objectStore(storeName).get(key);
      request.onsuccess = () => resolve(request.result || null);
      request.onerror = () => reject(request.error);
    });

    const writeImage = async (db, key, blob) => new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite');
      tx.objectStore(storeName).put(blob, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('Image could not be saved.'));
      tx.onabort = () => reject(tx.error || new Error('Image save was cancelled.'));
    });

    const removeImage = async (db, key) => new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite');
      tx.objectStore(storeName).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('Saved image could not be removed.'));
    });

    const setDisplayedImage = (img, key, blob) => {
      const oldUrl = objectUrls.get(key);
      if (oldUrl) URL.revokeObjectURL(oldUrl);
      if (!blob) {
        objectUrls.delete(key);
        img.src = img.dataset.acoustiqOriginalSrc;
        return;
      }
      const url = URL.createObjectURL(blob);
      objectUrls.set(key, url);
      img.src = url;
    };

    const prepareImage = async (img, key, db) => {
      if (!img.dataset.acoustiqOriginalSrc) img.dataset.acoustiqOriginalSrc = img.getAttribute('src') || img.src;
      img.dataset.acoustiqImageKey = key;
      const saved = await readImage(db, key);
      if (!disposed && saved) setDisplayedImage(img, key, saved);
      if (img.dataset.acoustiqImageReady === '1') return;
      img.dataset.acoustiqImageReady = '1';

      const parent = img.parentElement;
      if (!parent) return;
      if (getComputedStyle(parent).position === 'static') parent.style.position = 'relative';

      const controls = document.createElement('div');
      controls.className = 'ac-overview-image-controls';
      controls.setAttribute('aria-label', 'Image controls');

      const change = document.createElement('button');
      change.type = 'button';
      change.className = 'ac-overview-image-change';
      change.textContent = 'Change image';
      change.setAttribute('aria-label', 'Change this Overview image');

      const restore = document.createElement('button');
      restore.type = 'button';
      restore.className = 'ac-overview-image-restore';
      restore.textContent = 'Restore';
      restore.setAttribute('aria-label', 'Restore original Overview image');

      const input = document.createElement('input');
      input.type = 'file';
      input.accept = 'image/png,image/jpeg,image/webp,image/gif';
      input.hidden = true;
      controls.append(change, restore);
      parent.append(controls, input);

      const chooseFile = () => input.click();
      const imageClick = (event) => {
        if (event.target.closest('.ac-overview-image-controls')) return;
        chooseFile();
      };
      const changeClick = (event) => { event.stopPropagation(); chooseFile(); };
      const restoreClick = async (event) => {
        event.stopPropagation();
        if (!window.confirm('Restore the original image in this position?')) return;
        try {
          await removeImage(db, key);
          setDisplayedImage(img, key, null);
        } catch (error) {
          window.alert(error.message || 'Could not restore the original image.');
        }
      };
      const fileChange = async () => {
        const file = input.files && input.files[0];
        if (!file) return;
        if (!file.type.startsWith('image/')) {
          window.alert('Choose a valid image file.'); input.value = ''; return;
        }
        if (file.size > 10 * 1024 * 1024) {
          window.alert('Please choose an image smaller than 10 MB.'); input.value = ''; return;
        }
        try {
          await writeImage(db, key, file);
          setDisplayedImage(img, key, file);
        } catch (error) {
          window.alert(error.message || 'Image could not be saved in this browser.');
        } finally {
          input.value = '';
        }
      };

      img.addEventListener('click', imageClick);
      change.addEventListener('click', changeClick);
      restore.addEventListener('click', restoreClick);
      input.addEventListener('change', fileChange);
      cleanups.push(() => {
        img.removeEventListener('click', imageClick);
        change.removeEventListener('click', changeClick);
        restore.removeEventListener('click', restoreClick);
        input.removeEventListener('change', fileChange);
        controls.remove(); input.remove();
      });
    };

    let db;
    const scan = async () => {
      if (disposed) return;
      try {
        if (!db) db = await openDatabase();
        const hero = document.querySelector('.ops-hero-visual img');
        if (hero) await prepareImage(hero, 'hero', db);
        const gallery = [...document.querySelectorAll('.ops-visual-gallery .ops-gallery-card img')];
        for (let i = 0; i < gallery.length; i += 1) {
          await prepareImage(gallery[i], `gallery-${i}`, db);
        }
      } catch (error) {
        console.error('ACOUSTIQ Overview image manager:', error);
      }
    };

    scan();
    observer = new MutationObserver(() => scan());
    observer.observe(document.querySelector('.ops-dashboard') || document.body, { childList: true, subtree: true });

    return () => {
      disposed = true;
      if (observer) observer.disconnect();
      cleanups.forEach((cleanup) => cleanup());
      objectUrls.forEach((url) => URL.revokeObjectURL(url));
      if (db) db.close();
    };
  }, []);

return (
    <div className="ops-dashboard">



      <section className="ops-hero-layout" aria-label="ACOUSTIQ AI industrial acoustic monitoring">
        <div className="ops-hero-copy">
          <span className="ops-hero-eyebrow">INDUSTRIAL INTELLIGENCE</span>
          <h2>Hear the machine.<br />Understand its condition.</h2>
          <p>
            Advanced acoustic condition monitoring for industrial motors,
            pumps, fans and rotating equipment.
          </p>
          <div className="ops-hero-note">
            <span className="ops-hero-note-dot"></span>
            Engineering-led acoustic assessment
          </div>
        </div>
        <section className="ops-hero-visual" aria-label="Industrial motor monitoring">
          <img
            src="/images/acoustiq-overview/motor-monitoring-primary.png"
            alt="Industrial electric motor for acoustic condition monitoring"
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
          label={t("Baselines established")}
          value={baselineReady}
          description={t("Equipment ready for comparison")}
          symbol="baseline"
        />

        <Metric
          label={t("Pending setup")}
          value={pendingBaseline}
          description={t("Equipment requiring a baseline")}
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

                  <h4>{latest.label || 'Assessment completed'}</h4>
                </div>

                <span className={`ops-status ${condition.status}`}>
                  {t(condition.label)}
                </span>
              </div>

              <div className="ops-result-details">
                <div>
                  <span>{t("Condition index")}</span>
                  <strong>
                    {Number.isFinite(Number(latest.health))
                      ? `${Math.round(Number(latest.health))}%`
                      : '—'}
                  </strong>
                </div>

                <div>
                  <span>{t("Confidence")}</span>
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

              <p className="ops-disclaimer">
                This is an acoustic assessment result. Interpret it
                alongside engineering inspection and other relevant
                condition-monitoring evidence.
              </p>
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
                      {machine.demo
                        ? t('Demonstration equipment')
                        : t('Registered equipment')}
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
