// View 4: the 2D dashboard (PRD §8.8, UI1, UI4, UI6–UI8). Live values come from the WebSocket; slower
// things (scores, forecast, recommendations, accuracy) are polled from the REST API.
import { useState } from 'react'
import { Area, Bar, BarChart, CartesianGrid, ComposedChart, Legend, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { COLORS } from './layout'
import { post, useLive, usePoll, type Network } from './live'

type Scores = { campus: number; buildings: Record<string, { name: string; score: number; lpcd: number | null; norm_lpcd: number; reasons: string[] }> }
type Forecast = { hourly: { ts: string; value: number; lo: number; hi: number }[]; daily: { date: string; litres: number }[]
  next_7d_litres: number; last_7d_litres: number; change_pct: number; mape_daily_pct: number | null }
type Rec = { kind: string; priority: number; building: string | null; text: string; litres_per_day: number; rupees_per_month: number }
type Score = { scenarios: number; clean_scenarios: number; precision: number; naive_precision: number; false_alarms_per_day: number
  naive_false_alarms_per_day: number; per_type: Record<string, { n: number; recall: number; mean_ttd_min: number | null; naive_recall: number; naive_mean_ttd_min: number | null }> }
type Hist = Record<string, { ts: string; value: number }[]>
type Patterns = {
  campus: { days: number; avg_litres_day: number; weekday_litres: number; weekend_litres: number; trend_pct: number | null; max_day: string; max_litres: number }
  buildings: { id: string; name: string; avg_litres_day: number; weekday_litres: number; weekend_litres: number; peak_hour: number
    lpcd: number; norm_lpcd: number; vs_norm_pct: number; night_share_pct: number; trend_pct: number | null }[]
  daily: ({ date: string; weekend: boolean } & Record<string, number | string | boolean>)[]
  findings: string[]
}
const BCOL = ['#3D9BFF', '#7cc4ff', '#F0B53A', '#2BB3A3', '#8fd6cb', '#8E6CEF']

const kl = (l: number) => `${(l / 1000).toLocaleString('en-IN', { maximumFractionDigits: 1 })} kL`
const rs = (x: number) => `₹${Math.round(x).toLocaleString('en-IN')}`
const hhmm = (ts: string) => ts.slice(11, 16)
const day = (ts: string) => new Date(ts).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })

function Kpis() {
  const m = useLive(1000)
  const sc = usePoll<Scores>('/api/scores', 5000)
  const fc = usePoll<Forecast>('/api/forecast', 30000)
  const acc = usePoll<Score>('/api/score', 0)
  const items: [string, string, string?][] = [
    ['Water saving score', sc ? `${sc.campus}/100` : '…', sc && sc.campus < 80 ? 'bad' : 'good'],
    ['Lost to faults', m ? rs(m.totals.rupees_lost) : '…', m && m.totals.rupees_lost > 0 ? 'bad' : undefined],
    ['Saved by auto-response', m ? kl(m.totals.litres_saved) : '…', 'good'],
    ['Open alerts', m ? String(m.open_alerts.length) : '…', m && m.open_alerts.length ? 'bad' : 'good'],
    ['Next 7 days demand', fc ? `${kl(fc.next_7d_litres)} (${fc.change_pct > 0 ? '+' : ''}${fc.change_pct}%)` : '…'],
    ['Detector precision', acc ? `${Math.round(acc.precision * 1000) / 10}%` : 'run benchmark', 'good'],
  ]
  return <div className="kpis">{items.map(([k, v, c]) => <div key={k} className={`kpi-card ${c ?? ''}`}><small>{k}</small><b>{v}</b></div>)}</div>
}

/** PS03: "analyse historical consumption patterns". Daily use for 30 days, the pattern per building,
 *  and plain-English findings computed by the backend from the same data. */
function UsagePatterns({ net }: { net: Network }) {
  const p = usePoll<Patterns>('/api/patterns', 60000)
  if (!p) return <div className="panel"><h3>Usage patterns</h3><p className="sub">Loading 30 days of history…</p></div>
  const c = p.campus
  return (
    <div className="panel patterns">
      <div className="phead"><h3>Usage patterns <small>last {c.days} days of history, {kl(c.avg_litres_day)} a day on average</small></h3></div>
      <div className="pgrid">
        <div>
          <ResponsiveContainer width="100%" height={200}>
            <BarChart data={p.daily} margin={{ left: -6, right: 0, top: 4 }}>
              <CartesianGrid stroke="#eee3d3" vertical={false} />
              <XAxis dataKey="date" tickFormatter={(d) => day(String(d))} minTickGap={24} fontSize={11} />
              <YAxis fontSize={11} tickFormatter={(v) => `${Math.round(Number(v) / 1000)}k`} />
              <Tooltip labelFormatter={(d) => `${day(String(d))}${new Date(String(d)).getDay() % 6 === 0 ? ' (weekend)' : ''}`}
                formatter={(v, k) => [`${(Number(v) / 1000).toFixed(1)} kL`, net.buildings.find((b) => b.id === k)?.name ?? k]} />
              <Legend formatter={(k) => net.buildings.find((b) => b.id === k)?.name ?? k} wrapperStyle={{ fontSize: 11 }} />
              {net.buildings.map((b, i) => <Bar key={b.id} dataKey={b.id} stackId="d" fill={BCOL[i % BCOL.length]} isAnimationActive={false} />)}
            </BarChart>
          </ResponsiveContainer>
          <p className="sub">Each bar is one day. The low bars are weekends ({kl(c.weekend_litres)} vs {kl(c.weekday_litres)} on weekdays).</p>
        </div>
        <div>
          <table className="acc pat">
            <thead><tr><th>Building</th><th>Per day</th><th>Weekday / weekend</th><th>Peak</th><th>L / person</th><th>02–04 h</th><th>Week trend</th></tr></thead>
            <tbody>{p.buildings.map((r) => (
              <tr key={r.id}>
                <td>{r.name}</td><td>{kl(r.avg_litres_day)}</td>
                <td>{(r.weekday_litres / 1000).toFixed(1)} / {(r.weekend_litres / 1000).toFixed(1)} kL</td>
                <td>{String(r.peak_hour).padStart(2, '0')}:00</td>
                <td className={r.vs_norm_pct > 5 ? 'bad' : ''}>{r.lpcd.toFixed(0)} <span className="naive">/ {r.norm_lpcd}</span></td>
                <td className={r.night_share_pct > 2 ? 'bad' : ''}>{r.night_share_pct}%</td>
                <td>{r.trend_pct == null ? '—' : `${r.trend_pct > 0 ? '+' : ''}${r.trend_pct}%`}</td>
              </tr>))}</tbody>
          </table>
          <ul className="findings">{p.findings.map((f, i) => <li key={i}>{f}</li>)}</ul>
        </div>
      </div>
    </div>
  )
}

function Cards({ net, sel, setSel }: { net: Network; sel: string; setSel: (b: string) => void }) {
  const m = useLive(500)
  const sc = usePoll<Scores>('/api/scores', 5000)
  const r = m?.readings ?? {}
  return (
    <div className="cards">
      {net.buildings.map((b) => {
        const al = (m?.open_alerts ?? []).filter((a) => a.location === b.id || a.location === b.pipe || a.sensors.some((s) => s.endsWith(b.id) && s.length <= 5))
        const worst = al.find((a) => a.severity === 'critical' || a.severity === 'high') ?? al[0]
        const lvl = r['L' + b.id] ?? 0
        const idx = m?.supply.index[b.id]
        const s = sc?.buildings[b.id]
        return (
          <button key={b.id} className={`bcard ${sel === b.id ? 'sel' : ''} ${worst ? worst.severity : ''}`} onClick={() => setSel(b.id)}>
            <div className="bhead"><b>{b.name}</b><span className={`pill ${worst ? 'bad' : 'ok'}`}>{worst ? worst.type.replace('_', ' ') : 'normal'}</span></div>
            <div className="bgrid">
              <div><small>Use</small><b>{(r['C' + b.id] ?? 0).toFixed(1)}</b> L/min</div>
              <div><small>Inlet</small><b>{(r['B' + b.id] ?? 0).toFixed(1)}</b> L/min</div>
              <div><small>Pressure</small><b>{(r['PR_B' + b.id] ?? 0).toFixed(2)}</b> bar</div>
              <div><small>Score</small><b>{s?.score ?? '…'}</b>/100</div>
            </div>
            <div className="tank"><i style={{ width: `${lvl}%`, background: lvl >= 95 ? COLORS.warn : lvl <= 10 ? COLORS.alert : COLORS.water }} /><span>Tank {lvl.toFixed(0)}%</span></div>
            {idx != null && idx < 0.98 && <small className="served">Served {Math.round(idx * 100)}% of normal use (24 h)</small>}
          </button>
        )
      })}
    </div>
  )
}

function History({ b, name }: { b: string; name: string }) {
  const [span, setSpan] = useState<'24h' | '30d'>('24h')
  const m = useLive(5000)                 // window end follows the sim clock; refetch when it moves
  const to = m?.sim_time
  const frm = to ? new Date(new Date(to).getTime() - (span === '24h' ? 24 : 30 * 24) * 3600e3).toISOString().slice(0, 19) : null
  const h = usePoll<Hist>(to && frm ? `/api/readings?sensor=C${b},L${b}&frm=${frm}&to=${to}&res=${span === '24h' ? 15 : 180}` : null, 0)
  const data = (h?.['C' + b] ?? []).map((p, i) => ({ ts: p.ts, use: p.value, tank: h?.['L' + b]?.[i]?.value }))
  return (
    <div className="panel wide">
      <div className="phead"><h3>{name}: water use and tank level</h3>
        <div className="seg">{(['24h', '30d'] as const).map((s) => <button key={s} className={s === span ? 'on' : ''} onClick={() => setSpan(s)}>{s}</button>)}</div></div>
      <ResponsiveContainer width="100%" height={210}>
        <ComposedChart data={data} margin={{ left: -10, right: 0, top: 6 }}>
          <CartesianGrid stroke="#eee3d3" vertical={false} />
          <XAxis dataKey="ts" tickFormatter={span === '24h' ? hhmm : day} minTickGap={40} fontSize={11} />
          <YAxis yAxisId="l" fontSize={11} unit="" />
          <YAxis yAxisId="t" orientation="right" domain={[0, 100]} fontSize={11} unit="%" />
          <Tooltip labelFormatter={(t) => String(t).replace('T', ' ').slice(0, 16)} formatter={(v, k) => [`${Number(v).toFixed(1)}${k === 'tank' ? '%' : ' L/min'}`, k === 'tank' ? 'Tank' : 'Use']} />
          <Legend formatter={(k) => (k === 'tank' ? 'Tank level (%)' : 'Water use (L/min)')} />
          <Area yAxisId="t" dataKey="tank" stroke="#9fc6f5" fill="#dcebfc" isAnimationActive={false} />
          <Line yAxisId="l" dataKey="use" stroke={COLORS.water} dot={false} strokeWidth={2} isAnimationActive={false} />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  )
}

function ForecastPanel({ b, name }: { b: string; name: string }) {
  const [who, setWho] = useState<'campus' | 'building'>('campus')
  const f = usePoll<Forecast>(`/api/forecast?building=${who === 'campus' ? 'campus' : b}`, 30000)
  const data = (f?.hourly ?? []).map((p) => ({ ts: p.ts, value: p.value, band: [p.lo, p.hi] }))
  return (
    <div className="panel">
      <div className="phead"><h3>7-day demand forecast</h3>
        <div className="seg"><button className={who === 'campus' ? 'on' : ''} onClick={() => setWho('campus')}>Campus</button>
          <button className={who === 'building' ? 'on' : ''} onClick={() => setWho('building')}>{name}</button></div></div>
      {f && <p className="sub">Next 7 days <b>{kl(f.next_7d_litres)}</b> ({f.change_pct > 0 ? '+' : ''}{f.change_pct}% vs last week) · tested error <b>{f.mape_daily_pct}%</b> per day</p>}
      <ResponsiveContainer width="100%" height={170}>
        <ComposedChart data={data} margin={{ left: -10, right: 4 }}>
          <CartesianGrid stroke="#eee3d3" vertical={false} />
          <XAxis dataKey="ts" tickFormatter={day} minTickGap={30} fontSize={11} />
          <YAxis fontSize={11} />
          <Tooltip labelFormatter={(t) => String(t).replace('T', ' ').slice(0, 16)} formatter={(v) => (Array.isArray(v) ? `${v[0]}–${v[1]} L/min` : `${v} L/min`)} />
          <Area dataKey="band" stroke="none" fill="#dcebfc" isAnimationActive={false} />
          <Line dataKey="value" stroke={COLORS.water} dot={false} strokeWidth={1.6} isAnimationActive={false} />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  )
}

function Recs() {
  const recs = usePoll<Rec[]>('/api/recommendations', 4000)
  return (
    <div className="panel">
      <h3>What to do</h3>
      <ol className="recs">
        {(recs ?? []).slice(0, 6).map((r, i) => (
          <li key={i} className={`p${r.priority}`}><span>{r.text}</span>{r.rupees_per_month > 0 && <em>save {rs(r.rupees_per_month)}/month</em>}</li>
        ))}
      </ol>
    </div>
  )
}

function Accuracy() {
  const s = usePoll<Score>('/api/score', 0)
  if (!s) return <div className="panel"><h3>Detection accuracy</h3><p className="sub">Run <code>python benchmark.py</code> in backend/ to measure it.</p></div>
  return (
    <div className="panel">
      <h3>Detection accuracy <small>{s.scenarios} random faults + {s.clean_scenarios} clean runs</small></h3>
      <table className="acc"><thead><tr><th>Fault</th><th>Caught</th><th>Time to detect</th><th className="naive">Simple detector</th></tr></thead>
        <tbody>{Object.entries(s.per_type).map(([t, x]) => (
          <tr key={t}><td>{t.replace(/_/g, ' ')}</td><td><b>{Math.round(x.recall * 100)}%</b></td>
            <td>{x.mean_ttd_min === 0 ? 'same tick' : x.mean_ttd_min == null ? '—' : `${x.mean_ttd_min} min`}</td>
            <td className="naive">{Math.round(x.naive_recall * 100)}%</td></tr>))}</tbody></table>
      <p className="sub">Real alerts <b>{Math.round(s.precision * 1000) / 10}%</b> (simple: {Math.round(s.naive_precision * 100)}%) · false alarms <b>{s.false_alarms_per_day}</b>/day (simple: {s.naive_false_alarms_per_day})</p>
    </div>
  )
}

function Supply({ net }: { net: Network }) {
  const m = useLive(1000)
  const sup = m?.supply
  const set = (body: object) => post('/api/supply', body)
  return (
    <div className="panel">
      <h3>Fair supply <small>when there isn't enough water</small></h3>
      <div className="supply-row">
        <label>Supply <select value={sup?.limit ?? ''} onChange={(e) => set({ limit: e.target.value === '' ? null : Number(e.target.value) })}>
          <option value="">normal (no limit)</option>{[0.9, 0.8, 0.7, 0.6, 0.5].map((v) => <option key={v} value={v}>{Math.round(v * 100)}% of demand</option>)}
        </select></label>
        <label className="toggle"><input type="checkbox" checked={!!sup?.fair} onChange={(e) => set({ fair: e.target.checked })} /> Share fairly</label>
      </div>
      <div className="bars">
        {net.buildings.map((b) => {
          const v = sup?.index[b.id]
          return <div key={b.id} className="bar"><span>{b.name}</span><i style={{ width: `${(v ?? 0) * 100}%`, background: v != null && v < 0.7 ? COLORS.alert : v != null && v < 0.9 ? COLORS.warn : COLORS.ok }} /><b>{v == null ? '…' : `${Math.round(v * 100)}%`}</b></div>
        })}
      </div>
      <p className="sub">Bar = water actually used ÷ normal use, last 24 h. Without fair sharing, buildings at the end of the line run dry first.</p>
    </div>
  )
}

export function Dashboard({ net }: { net: Network }) {
  const [sel, setSel] = useState(net.buildings[0].id)
  const name = net.buildings.find((b) => b.id === sel)?.name ?? ''
  return (
    <div className="dash">
      <Kpis />
      <Cards net={net} sel={sel} setSel={setSel} />
      <UsagePatterns net={net} />
      <div className="row"><History b={sel} name={name} /><ForecastPanel b={sel} name={name} /></div>
      <div className="row three"><Recs /><Accuracy /><Supply net={net} /></div>
    </div>
  )
}
