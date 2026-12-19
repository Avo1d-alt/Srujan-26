import { lazy, Suspense, useEffect, useState } from 'react'
import { get, post, pumpPlanText, useLive } from './live'
import { QualityCircuit } from './QualityCircuit'
import { DEVICE_INFO, type QualityState } from './qualityTypes'
import { SceneBoundary, webglAvailable } from './SceneBoundary'
const DeviceScene = lazy(() => import('./QualityScene'))
const PRESETS = [['clear', 'Clear water'], ['muddy', 'Muddy water'], ['salty', 'Salty water'], ['warm', 'Warm water'], ['sensor_dropout', 'Sensor dropout']]

/** Plain-words descriptions for the inspector; the technical text sits behind "Technical details". */
const PLAIN: Record<string, { title: string; text: string }> = {
  tds: { title: 'Salt sensor', text: 'Measures the salts dissolved in the water. Above 500 ppm the water counts as not good.' },
  turbidity: { title: 'Cloudiness sensor', text: 'Shines light through the water; muddy water blocks more of it. Above 5 NTU the water counts as not good.' },
  temperature: { title: 'Temperature probe', text: 'Measures how warm the water is, so the salt reading can be corrected.' },
  valve: { title: 'Supply valve', text: 'Stays open while the water is good and shuts when it is not, so bad water does not reach the buildings.' },
  relay: { title: 'Valve switch', text: 'A small switch the controller uses to open and close the valve.' },
  esp32: { title: 'Controller', text: 'The small computer that reads the sensors and decides when to shut the valve.' },
  oled: { title: 'Display', text: 'Shows the latest readings on site.' },
}

function Reading({ label, hint, value, unit, limit, bad }: { label: string; hint?: string; value: string; unit: string; limit?: number; bad?: boolean }) {
  const pct = limit ? Math.min(100, (Number(value) / limit) * 100) : null
  return <div className={`ql-card ${bad ? 'bad' : ''}`}>
    <span>{label}{hint && <small>{hint}</small>}</span>
    <b>{value}<i>{unit}</i></b>
    {pct != null && <div className="ql-meter" aria-hidden="true"><i style={{ width: `${isNaN(pct) ? 0 : pct}%` }} /><em style={{ left: '100%' }} /></div>}
    {limit != null && <small className="ql-limit">too high above {limit} {unit}</small>}
  </div>
}

export function Quality() {
  const [q, setQ] = useState<QualityState | null>(null)
  const [offline, setOffline] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [selected, setSelected] = useState<string | null>(null)
  const [tab, setTab] = useState<'circuit' | 'devices'>('circuit')
  const [drawer, setDrawer] = useState<'activity' | 'packet' | null>(null)
  const [has3d] = useState(webglAvailable)
  const m = useLive(250)
  useEffect(() => {
    let active = true
    const load = () => get<QualityState>('/api/quality').then((data) => { if (active) { setQ(data); setOffline(false) } }).catch(() => { if (active) setOffline(true) })
    load(); const timer = setInterval(load, 750)
    return () => { active = false; clearInterval(timer) }
  }, [])
  const command = async (operation: string, value?: string) => {
    setBusy(true); setError('')
    const result = await post('/api/quality', { operation, value })
    if (result.detail) setError(typeof result.detail === 'string' ? result.detail : 'Request rejected')
    else setQ(result)
    setBusy(false)
  }
  if (!q) return <main className="quality-lab"><p className="lab-loading">{offline ? 'Station offline. Reconnecting…' : 'Starting the water check…'}</p></main>
  const r = q.reading
  const closed = q.valve === 'CLOSED'
  const tooSalty = r.tds_ppm > q.limits.tds_ppm
  const tooCloudy = (r.turbidity_ntu ?? 0) > q.limits.turbidity_ntu
  const verdict = offline ? ['bad', 'No connection'] : closed ? ['bad', 'Not good: supply stopped'] : !r.within_limits ? ['warn', 'Checking the water…'] : ['good', 'Water is good']
  const notice = m?.community_notice
  const info = selected ? PLAIN[selected] : null
  const tech = selected ? DEVICE_INFO[selected] : null
  const steps: [string, string, 'on' | 'ok' | 'bad' | 'off'][] = [
    ['Water arrives from the pump', pumpPlanText(m), m?.pump === 'ON' ? 'on' : 'off'],
    ['Sensors test it in a glass', r.valid ? `Salt ${r.tds_ppm.toFixed(0)} ppm · cloudiness ${r.turbidity_ntu?.toFixed(1)} NTU · ${r.temperature_c.toFixed(1)} °C` : 'A sensor is not giving a reading', r.valid ? 'on' : 'bad'],
    ['The valve decides', closed ? 'Not good: the valve shuts and no water goes on' : 'Good: the valve stays open and water goes on to the campus', closed ? 'bad' : 'ok'],
    ['Residents are told', closed ? (notice?.kind === 'notice' ? `Message sent at ${notice.ts.slice(11, 16)} in English, Hindi and Marathi` : 'A message is being sent') : 'No message needed', closed ? 'bad' : 'off'],
  ]
  return <main className="quality-lab ql">
    <header className="ql-head">
      <h1>Water quality check</h1>
      <span className={`ql-verdict ${verdict[0]}`}>{verdict[1]}</span>
      <div className="lab-view-switch"><button className={tab === 'circuit' ? 'on' : ''} onClick={() => { setTab('circuit'); setSelected(null) }}>Circuit</button><button className={tab === 'devices' ? 'on' : ''} onClick={() => { setTab('devices'); setSelected(null) }}>3D view</button></div>
    </header>
    <section className="ql-readings" aria-label="Live readings">
      <Reading label="Salt level" hint="TDS" value={r.tds_ppm.toFixed(0)} unit="ppm" limit={q.limits.tds_ppm} bad={tooSalty} />
      <Reading label="Cloudiness" hint="turbidity" value={r.turbidity_ntu == null ? '—' : r.turbidity_ntu.toFixed(1)} unit="NTU" limit={q.limits.turbidity_ntu} bad={tooCloudy || !r.valid} />
      <Reading label="Temperature" value={r.temperature_c.toFixed(1)} unit="°C" />
      <div className={`ql-card ${closed ? 'bad' : m?.pump === 'OFF' ? '' : 'good'}`}><span>Water supply</span><b className="ql-supply">{closed ? 'Stopped' : m?.pump === 'OFF' ? 'Waiting' : 'Flowing'}</b><small className="ql-limit">{closed ? 'The valve is shut' : m?.pump === 'OFF' ? 'Valve open, pump is off' : 'The valve is open'}</small></div>
    </section>
    {(error || offline) && <div className="lab-error" role="alert">{offline ? 'Connection lost. Readings may be old.' : error}<button aria-label="Dismiss error" onClick={() => setError('')}>×</button></div>}
    <div className="ql-main">
      <section className={`lab-workspace ql-canvas ${m?.paused ? 'lab-paused' : ''}`}>
        <div className="lab-canvas-caption"><span>{tab === 'circuit' ? 'THE CIRCUIT' : 'THE CIRCUIT IN 3D'}</span><span>{tab === 'circuit' ? 'Click a part to learn what it does' : 'Drag to turn · scroll to zoom · click a part'}</span></div>
        {tab === 'circuit' ? <QualityCircuit q={q} selected={selected ?? ''} onSelect={setSelected} running={!m?.paused} /> : <div className="lab-three">{has3d ? <SceneBoundary fallback={<p>3D is not available. The circuit still works.</p>}><Suspense fallback={<p>Loading 3D view…</p>}><DeviceScene q={q} selected={selected} onSelect={setSelected} running={!m?.paused} /></Suspense></SceneBoundary> : <p>3D needs WebGL. Use the Circuit view.</p>}</div>}
        <div className="lab-workspace-legend"><span><i style={{ background: 'var(--accent)' }} />SIGNAL</span><span><i style={{ background: 'var(--bad)' }} />12 V POWER</span><span><i style={{ background: '#38BDD1' }} />WATER</span></div>
        {info && <aside className="lab-inspector" aria-label="Part details"><button className="lab-dismiss" onClick={() => setSelected(null)} aria-label="Close">×</button><h2>{info.title}</h2><p>{info.text}</p>
          <div className="lab-inspector-reading">{selected === 'tds' ? `${r.tds_ppm} ppm now` : selected === 'turbidity' ? `${r.turbidity_ntu ?? 'no reading'} NTU now` : selected === 'temperature' ? `${r.temperature_c} °C now` : selected === 'valve' || selected === 'relay' ? (closed ? 'Valve shut' : 'Valve open') : verdict[1]}</div>
          {tech && <details><summary>Technical details</summary><code>{tech.title} · {tech.pin}</code></details>}</aside>}
      </section>
      <aside className="ql-side">
        <h2>What is happening</h2>
        <ol className="ql-steps">{steps.map(([title, text, tone], i) => <li key={title} className={tone}><span>{i + 1}</span><div><b>{title}</b><p>{text}</p></div></li>)}</ol>
        <div className="ql-controls">
          <label>Test with<select aria-label="Water to test" value={q.preset} disabled={busy || offline} onChange={(e) => command('preset', e.target.value)}>{PRESETS.map(([v, label]) => <option key={v} value={v}>{label}</option>)}</select></label>
          <div className="ql-buttons">
            <button disabled={busy || closed} onClick={() => command('close')}>Stop supply</button>
            <button className="primary" disabled={busy || !closed || !q.can_acknowledge} onClick={() => command('acknowledge')}>Restart supply</button>
          </div>
          {closed && !q.can_acknowledge && <small>Restart is possible after 3 good readings in a row ({Math.min(q.good_samples, 3)} so far).</small>}
        </div>
        <details className="ql-more"><summary>More</summary>
          <div className="ql-buttons">
            <button className={m?.paused ? 'paused' : ''} onClick={() => post('/api/sim', { paused: !m?.paused })}>{m?.paused ? 'Resume simulation' : 'Pause simulation'}</button>
            <button disabled={busy || q.preset !== 'clear' || !r.valid || !r.within_limits} onClick={() => command('calibrate')} title="Set the cloudiness sensor to zero using clear water">Reset cloudiness to zero</button>
            <button className={drawer === 'activity' ? 'on' : ''} onClick={() => setDrawer(drawer === 'activity' ? null : 'activity')}>History {q.events.length > 0 && <b>{q.events.length}</b>}</button>
            <button className={drawer === 'packet' ? 'on' : ''} onClick={() => setDrawer(drawer === 'packet' ? null : 'packet')}>Raw data</button>
          </div>
        </details>
        <p className="ql-foot">A quick check only. It does not prove water is safe to drink.</p>
      </aside>
    </div>
    {drawer && <section className="lab-drawer"><header><h2>{drawer === 'packet' ? 'Raw data' : 'History'}</h2><button aria-label="Close" onClick={() => setDrawer(null)}>×</button></header>{drawer === 'packet' ? <pre>{JSON.stringify({ station: 'Q-01', ...r, valve: q.valve, status: q.status }, null, 2)}</pre> : <ol>{q.events.length ? q.events.map((e, i) => <li key={`${e.ts}-${i}`}><time>{e.ts?.slice(11, 16) ?? 'start'}</time>{e.text}</li>) : <li>Nothing has happened yet.</li>}</ol>}</section>}
  </main>
}
