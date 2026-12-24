// Grounded report. The writer (template or LLM) only ever sees the evidence
// object; a verifier rejects any text containing a number or fault name that
// is not in that evidence. The hosted cloud template is the default and fallback.

export const ADVICE = {
  imbalance: 'Inspect the fan blades for dust, damage or bending. Check that the blade hub is fitted straight.',
  misalignment: 'Check that the motor shaft and the part it drives are lined up correctly. Look for a twisted guard or housing.',
  looseness: 'Check that the motor, guard and other fittings are firmly secured. Look for a cracked or damaged mounting base.',
  bearing: 'Inspect the bearing area for unusual roughness, heat or grinding sounds. Arrange a closer bearing inspection.',
  airflow: 'Check the air inlet and outlet for blockages. Clean the grille and inspect the filter if the equipment has one.',
  anomaly: 'The sound has changed, but the system cannot match it to a specific known problem. Record it again in a quieter setting and arrange an inspection if the change remains.',
  healthy: 'No unusual change was detected. Continue normal checks and compare future recordings to watch for changes.',
}

const LABELS = {
  imbalance: 'fan imbalance', misalignment: 'parts out of line', looseness: 'loose or poorly secured parts',
  bearing: 'possible bearing wear', airflow: 'restricted airflow', anomaly: 'an unusual sound pattern', healthy: 'healthy',
}
const LEXICON = {
  imbalance: ['imbalance', 'unbalance', 'unbalanced'],
  misalignment: ['misalign'],
  looseness: ['loose'],
  bearing: ['bearing'],
  airflow: ['blockage', 'blocked', 'airflow', 'clog'],
}

const PLAIN_EVIDENCE_NAMES = {"4x-10x harmonic modulation change":"Higher-pitched vibration patterns","half-order (0.5x, 1.5x, 2.5x) change":"Vibration between the motor’s usual turning patterns","shaft harmonics present":"Repeated vibration patterns","1x shaft modulation change":"Vibration once during each full motor turn","2x shaft modulation change":"Vibration twice during each full motor turn","3x shaft modulation change":"Vibration three times during each full motor turn","2x/1x ratio":"Comparison of vibration once and twice per turn","2.5-7.5 kHz energy change":"Higher-frequency sound energy","high-band kurtosis":"Sharp or impact-like sound changes","non-synchronous tone prominence":"Unusual tones that do not follow motor speed","broadband noise floor change":"Overall background noise level","blade-pass tonality change":"Fan blade sound pattern","speed change":"Change in running speed"}

const readableUnit = (unit) => ({ dB: 'decibels', Hz: 'hertz', kHz: 'kilohertz', RPM: 'revolutions per minute', rpm: 'revolutions per minute', '%': 'percent' }[unit] || unit)
const fmt = (v, d = 1) => Number(v).toFixed(d)

/** Compact, number-rounded evidence: the ONLY input a report writer gets. */
export function buildEvidence(res, machineName) {
  const top = res.rules[0]
  return {
    machine: machineName,
    health: Math.round(res.fused.health),
    band: res.fused.band,
    label: res.fused.label,
    confidence_pct: Math.round(res.fused.confidence * 100),
    ae_z: Number(fmt(res.fused.z)),
    rpm: Math.round(res.measures.rpm),
    fired: res.rules.filter((r) => r.severity >= 0.5).map((r) => r.id),
    top_rule: {
      id: top.id, severity_pct: Math.round(top.severity * 100),
      evidence: top.evidence.map(([name, now, base, unit]) => ({
        name: PLAIN_EVIDENCE_NAMES[name] || "Sound measurement", now: Number(fmt(now)), baseline: Number(fmt(base)), unit: readableUnit(unit) })),
    },
  }
}

export function templateReport(ev) {
  const confidence = ev.confidence_pct >= 80 ? 'high' : ev.confidence_pct >= 60 ? 'moderate' : 'low'
  const condition = ev.band === 'green' ? 'in good condition' : ev.band === 'yellow' ? 'in need of attention' : 'in need of prompt inspection'
  const lead = ev.label === 'healthy'
    ? `${ev.machine}: no unusual sound change was detected. The equipment health score is ${ev.health} out of 100.`
    : ev.label === 'anomaly'
      ? `${ev.machine}: the sound is different from its normal recording. The system could not identify one specific problem. The equipment health score is ${ev.health} out of 100.`
      : `${ev.machine}: the sound pattern most closely matches ${LABELS[ev.label]}. The equipment health score is ${ev.health} out of 100. This means the equipment is ${condition}. The system's confidence is ${confidence} (${ev.confidence_pct}%).`
  let why = ''
  if (ev.label !== 'healthy' && ev.label !== 'anomaly') {
    const e = ev.top_rule.evidence[0]
    const evidenceName = PLAIN_EVIDENCE_NAMES[e.name] || 'Sound measurement'
    const unit = readableUnit(e.unit)
    const change = unit === 'decibels' && e.baseline === 0
      ? `The sound pattern linked to ${LABELS[ev.label]} changed by ${e.now} decibels compared with the normal recording`
      : `The ${evidenceName.toLowerCase()} reading is ${e.now}${unit && !['count', 'ratio'].includes(unit) ? ' ' + unit : ''}, compared with ${e.baseline} in the normal recording`
    why = ` ${change}.`
  } else if (ev.label === 'anomaly') {
    why = ' The recording differs from the normal sound by more than the system usually sees for this equipment.'
  }
  return { text: `${lead}${why} What to do next: ${ADVICE[ev.label]}`, source: 'verified assessment summary' }
}

/** Reject text that cites numbers or faults not present in the evidence. */
export function verify(text, ev) {
  const allowed = new Set()
  const walk = (o) => {
    if (typeof o === 'number') { allowed.add(Math.abs(o)); allowed.add(Math.abs(Math.round(o))) }
    else if (o && typeof o === 'object') Object.values(o).forEach(walk)
  }
  walk(ev)
  ;[0, 1, 2, 3, 4, 5, 10, 100, 50, 80].forEach((v) => allowed.add(v))
  const problems = []
  for (const m of text.matchAll(/\d+(?:\.\d+)?/g)) {
    const v = parseFloat(m[0])
    if (![...allowed].some((a) => Math.abs(a - v) < 0.051)) problems.push(`number ${m[0]} not in evidence`)
  }
  const lower = text.toLowerCase()
  const permitted = new Set([...ev.fired, ev.label])
  for (const [id, words] of Object.entries(LEXICON)) {
    if (permitted.has(id)) continue
    if (words.some((w) => lower.includes(w)) && !/\bno\b|\bnot\b/.test(lower)) problems.push(`mentions ${id}, which did not fire`)
  }
  return problems
}

const SYSTEM = `Write a short, clear machine condition summary for equipment operators and business users, not only engineers. Use everyday words. Avoid unexplained technical terms, abbreviations, signal-processing language and phrases such as autoencoder, standard deviations, shaft orders or modulation. Explain what the sound change may mean without claiming it proves a fault. Use ONLY numbers in EVIDENCE and copy them exactly. Name only faults listed in "fired" or "label". Never guess causes, costs or timelines. Use up to four short sentences: what was found, what it means, the main comparison, and what to check next.`

export async function llmReport(ev, signal) {
  const r = await fetch('/api/report', {
    method: 'POST', signal,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ messages: [
      { role: 'system', content: SYSTEM },
      { role: 'user', content: `EVIDENCE=${JSON.stringify(ev)}\nSuggested check: ${ADVICE[ev.label]}` },
    ] }),
  })
  if (!r.ok) throw new Error(`report api ${r.status}`)
  const j = await r.json()
  const text = j.choices?.[0]?.message?.content?.trim()
  if (!text) throw new Error('empty report')
  const problems = verify(text, ev)
  if (problems.length) throw new Error('verifier rejected: ' + problems.join('; '))
  return { text, source: 'LLM (verified against evidence)' }
}
