// UI3: one alert in full: what, where, why (the readings that triggered it), what the system did, what to do.
import { CartesianGrid, Legend, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { COLORS } from './layout'
import { post, usePoll, type Action, type Alert } from './live'

type Detail = Alert & { history: Record<string, { ts: string; value: number | null }[]>; actions: Action[]; readings: Record<string, number | null> }
type Rec = { kind: string; text: string; rupees_per_month: number }
const LINE = [COLORS.water, COLORS.alert, COLORS.ok, COLORS.i2c, COLORS.signal, COLORS.gnd]

export function AlertDetail({ id, onClose }: { id: number; onClose: () => void }) {
  const d = usePoll<Detail>(`/api/alerts/${id}`, 3000)
  const recs = usePoll<Rec[]>('/api/recommendations', 5000)
  if (!d) return null
  const flows = Object.keys(d.history).filter((s) => !s.startsWith('PR_') && !s.startsWith('L'))
  const other = Object.keys(d.history).filter((s) => !flows.includes(s))
  const rows = (d.history[flows[0] ?? other[0]] ?? []).map((p, i) => Object.fromEntries([['ts', p.ts], ...Object.keys(d.history).map((s) => [s, d.history[s][i]?.value])]))
  const rec = recs?.find((r) => r.text.includes(d.location_name.split(' (')[0]) || (r.kind === d.type))
  return (
    <div className="modal" onClick={onClose}>
      <div className="sheet" onClick={(e) => e.stopPropagation()}>
        <button className="x" onClick={onClose}>✕</button>
        <h2 className={d.severity}>{d.type.replace(/_/g, ' ')} · {d.location_name}</h2>
        <p className="why">{d.explanation}</p>
        <div className="facts">
          <div><small>Severity</small><b>{d.severity}</b></div>
          <div><small>Started</small><b>{d.start.replace('T', ' ').slice(0, 16)}</b></div>
          <div><small>Duration</small><b>{d.duration_min} min</b></div>
          <div><small>Water lost</small><b>{Math.round(d.litres_lost).toLocaleString('en-IN')} L</b></div>
          <div><small>Cost</small><b>₹{d.rupees_lost.toLocaleString('en-IN')}</b></div>
          <div><small>Status</small><b>{d.status}</b></div>
        </div>
        {d.action && <p className="done">✅ {d.action}{d.actions[0]?.saved_l ? ` · saves ≈ ${Math.round(d.actions[0].saved_l / 1000)} kL vs a 4-hour manual response` : ''}</p>}
        {rec && <p className="todo">👉 {rec.text}</p>}
        <h4>Readings that triggered it (2 h before → now)</h4>
        <ResponsiveContainer width="100%" height={230}>
          <LineChart data={rows} margin={{ left: -10, right: 4 }}>
            <CartesianGrid stroke="#eee3d3" vertical={false} />
            <XAxis dataKey="ts" tickFormatter={(t) => String(t).slice(11, 16)} minTickGap={30} fontSize={11} />
            <YAxis yAxisId="f" fontSize={11} />
            {other.length > 0 && <YAxis yAxisId="o" orientation="right" fontSize={11} />}
            <Tooltip labelFormatter={(t) => String(t).replace('T', ' ').slice(0, 16)} />
            <Legend />
            <ReferenceLine yAxisId="f" x={d.start} stroke={COLORS.alert} strokeDasharray="4 3" label={{ value: 'alert', fontSize: 11, fill: COLORS.alert }} />
            {flows.map((s, i) => <Line key={s} yAxisId="f" dataKey={s} stroke={LINE[i % LINE.length]} dot={false} isAnimationActive={false} />)}
            {other.map((s, i) => <Line key={s} yAxisId="o" dataKey={s} stroke={LINE[(i + 3) % LINE.length]} strokeDasharray="5 3" dot={false} isAnimationActive={false} />)}
          </LineChart>
        </ResponsiveContainer>
        <small className="sub">Solid lines: flow (L/min). Dashed lines: pressure (bar) or tank level (%), right axis.</small>
        {d.status !== 'resolved' && <button className="resolve" onClick={() => post(`/api/alerts/${d.id}/resolve`).then(onClose)}>Mark as fixed</button>}
      </div>
    </div>
  )
}

/** UI10: a short two-tone alarm for critical alerts (Web Audio, no sound files). */
let ctx: AudioContext | null = null
export function alarm() {
  try {
    ctx = ctx ?? new AudioContext()
    const t = ctx.currentTime
    ;[880, 660, 880, 660].forEach((hz, i) => {
      const o = ctx!.createOscillator(), g = ctx!.createGain()
      o.frequency.value = hz; o.type = 'square'
      g.gain.setValueAtTime(0.06, t + i * 0.18); g.gain.exponentialRampToValueAtTime(0.0001, t + i * 0.18 + 0.16)
      o.connect(g).connect(ctx!.destination); o.start(t + i * 0.18); o.stop(t + i * 0.18 + 0.17)
    })
  } catch { /* no audio device: stay silent */ }
}
