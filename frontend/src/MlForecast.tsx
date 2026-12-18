// ML forecast panel: a trained gradient-boosting model predicts every building's tank
// level for the next 24 hours from the readings history (backend/ml_forecast.py).
// Kept in its own file so the dashboard grid and the charts above stay untouched.
import { usePoll } from './live'
import { useTheme } from './prefs'

type Point = { ts: string; level_pct: number }
type BuildingForecast = {
  building: number
  name: string
  level_now_pct: number
  lowest_pct: number
  lowest_at: string
  series: Point[]
}
type DayDemand = { date: string; litres: number }
type MlDemand = {
  generated_for: string
  accuracy: { mae_litres: number; baseline_litres: number; better_pct: number }
  buildings: { building: number; name: string; days: DayDemand[] }[]
  total: DayDemand[]
}
type MlForecast = {
  generated_for: string
  step_minutes: number
  accuracy: { mae_24h_pct: number; baseline_24h_pct: number; r2: number }
  buildings: BuildingForecast[]
}

/** A tiny inline sparkline: no chart library, so it cannot disturb the panel layout. */
function Spark({ points, colour, low }: { points: Point[]; colour: string; low: number }) {
  const w = 132
  const h = 34
  if (!points.length) return <svg width={w} height={h} />
  const values = points.map((p) => p.level_pct)
  const min = Math.min(...values, low) - 2
  const max = Math.max(...values) + 2
  const span = Math.max(1, max - min)
  const x = (i: number) => (i / Math.max(1, points.length - 1)) * w
  const y = (v: number) => h - ((v - min) / span) * h
  const d = values.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ')
  const lowest = Math.min(...values)
  const lowIdx = values.indexOf(lowest)
  return (
    <svg width={w} height={h} className="spark" aria-hidden="true">
      <path d={`${d} L${w},${h} L0,${h} Z`} fill={colour} opacity={0.12} />
      <path d={d} fill="none" stroke={colour} strokeWidth={1.7} strokeLinejoin="round" />
      <circle cx={x(lowIdx)} cy={y(lowest)} r={2.4} fill={colour} />
    </svg>
  )
}

const kL = (litres: number) => `${(litres / 1000).toFixed(1)} kL`
const dayLabel = (iso: string) =>
  new Date(iso + 'T00:00:00').toLocaleDateString([], { weekday: 'short', day: 'numeric' })

/** Next 7 days of demand, per building and for the campus. */
function Demand7({ pal }: { pal: ReturnType<typeof useTheme>['pal'] }) {
  const d = usePoll<MlDemand>('/api/ml/demand', 300000)
  if (!d) return null
  const peak = Math.max(...d.total.map((x) => x.litres), 1)
  return (
    <>
      <h4 className="sub ml-sub">Next 7 days demand</h4>
      <div className="ml-days">
        {d.total.map((day) => (
          <div key={day.date} className="ml-day">
            <span><i style={{ height: `${Math.max(6, (100 * day.litres) / peak)}%`, background: pal.water }} /></span>
            <b>{kL(day.litres)}</b>
            <small>{dayLabel(day.date)}</small>
          </div>
        ))}
      </div>
      <p className="sub">
        Trained on 120 days of consumption · error {d.accuracy.mae_litres.toLocaleString()} L/day, about{' '}
        {((100 * d.accuracy.mae_litres) / Math.max(1, d.total[0]?.litres ?? 1)).toFixed(1)}% of a campus day ·
        {' '}{d.accuracy.better_pct}% better than a flat 7-day average
      </p>
    </>
  )
}

export function MlForecast() {
  const { pal } = useTheme()
  const f = usePoll<MlForecast>('/api/ml/forecast', 60000)
  if (!f) return <div className="panel ml-fc"><h3>ML tank forecast</h3><p className="sub">Training the model on the readings history…</p></div>

  const gain = f.accuracy.baseline_24h_pct
    ? Math.round(100 * (1 - f.accuracy.mae_24h_pct / f.accuracy.baseline_24h_pct))
    : 0
  const clock = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })

  return (
    <div className="panel ml-fc">
      <div className="phead">
        <h3>ML tank forecast · next 24 h</h3>
        <span className="ml-badge" title="mean absolute error at 24 hours, against a persistence baseline">
          {f.accuracy.mae_24h_pct}% error · {gain}% better than flat
        </span>
      </div>
      <table className="ml-table">
        <thead>
          <tr><th>Building</th><th>Now</th><th>24 h shape</th><th>Trough</th></tr>
        </thead>
        <tbody>
          {f.buildings.map((b) => {
            const risky = b.lowest_pct < 35
            return (
              <tr key={b.building}>
                <td>{b.name}</td>
                <td><b>{b.level_now_pct}%</b></td>
                <td><Spark points={b.series} colour={pal.water} low={b.lowest_pct} /></td>
                <td style={{ color: risky ? pal.warn : undefined }}>
                  <b>{b.lowest_pct}%</b> <small>at {clock(b.lowest_at)}</small>
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
      <Demand7 pal={pal} />
      <p className="sub">
        Tank shape: gradient boosting, trained on 120 days of readings · {f.buildings.length} buildings ·
        {f.step_minutes} min steps · R² {f.accuracy.r2} · error at 24 h {f.accuracy.mae_24h_pct}%
        vs {f.accuracy.baseline_24h_pct}% if it just stayed flat
      </p>
    </div>
  )
}
