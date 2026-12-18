// Day/night dial, docked to the bottom edge of the screen. Static mountains; a sun (06-18) or moon (18-06) travels round
// them from the left end of the arc to the right. It follows the simulation clock; drag the sun or moon to set the time
// of day. The sky colours come from daytime.ts, the same palette the campus uses, so dial and scene always match.
import { useRef, useState } from 'react'
import * as THREE from 'three'
import { body, phaseName, skyAt } from './daytime'
import { post, useLive } from './live'

const CX = 180, CY = 135, R = 112
const at = (p: number, r = R) => { const a = Math.PI * (1 - p); return [CX + r * Math.cos(a), CY - r * Math.sin(a)] as const }
const hex = (c: THREE.Color) => `#${c.getHexString()}`
const hhmm = (h: number) => `${String(Math.floor(h) % 24).padStart(2, '0')}:${String((Math.round(((h % 1) * 60) / 5) * 5) % 60).padStart(2, '0')}`
const hourOf = (day: boolean, p: number) => (day ? 6 + 12 * p : (18 + 12 * p) % 24)
const TICKS = { day: ['6', '9', '12', '15', '18'], night: ['18', '21', '0', '3', '6'] }

export function DayNight() {
  const m = useLive(250)
  const t = m?.sim_time ? new Date(m.sim_time) : null
  const [drag, setDrag] = useState<number | null>(null)       // progress while the user holds the sun or moon
  const [hover, setHover] = useState(false)
  const svg = useRef<SVGSVGElement>(null)
  if (!t) return null
  const clock = body(t.getHours() + t.getMinutes() / 60)
  const day = clock.day
  const p = drag ?? clock.p
  const hour = hourOf(day, p)
  const sky = skyAt(hour)
  const [x, y] = at(p)
  const alt = Math.sin(Math.PI * (1 - p))                      // 0 on the horizon, 1 overhead
  const core = new THREE.Color('#fff2b0').lerp(sky.light, 1 - Math.min(1, alt * 2.5))   // the sun reddens as it nears the horizon

  const move = (e: React.PointerEvent) => {
    const s = svg.current!, pt = s.createSVGPoint()
    pt.x = e.clientX; pt.y = e.clientY
    const q = pt.matrixTransform(s.getScreenCTM()!.inverse())
    const a = Math.atan2(CY - q.y, q.x - CX)                  // angle round the mountains: 0 = right end, pi = left end
    setDrag(Math.min(1, Math.max(0, 1 - Math.min(Math.PI, Math.max(0, a)) / Math.PI)))
  }
  const release = async () => {
    if (drag == null) return
    await post('/api/sim', { jump_to: hhmm(hourOf(day, drag)) })
    setDrag(null)
  }
  const grab = (e: React.PointerEvent<SVGGElement>) => { e.currentTarget.ownerSVGElement!.setPointerCapture(e.pointerId); setDrag(clock.p) }
  const fade = { transition: 'opacity .9s ease' }

  return (
    <div className="daynight" aria-label={`${phaseName(hour)} ${hhmm(hour)}`}>
      <svg ref={svg} viewBox="0 0 360 150" onPointerMove={(e) => drag != null && move(e)} onPointerUp={release} onPointerLeave={release}>
        <defs>
          <clipPath id="dn-dome"><path d={`M${CX - 130} ${CY} A130 130 0 0 1 ${CX + 130} ${CY} Z`} /></clipPath>
          <linearGradient id="dn-sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={hex(sky.top)} /><stop offset="1" stopColor={hex(sky.hor)} /></linearGradient>
          <linearGradient id="dn-glow" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={hex(sky.hor)} stopOpacity="0" /><stop offset="1" stopColor={hex(sky.hor)} stopOpacity=".85" /></linearGradient>
          <linearGradient id="dn-l-d" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#3aa3ea" /><stop offset="1" stopColor="#5a86f2" /></linearGradient>
          <linearGradient id="dn-r-d" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#7b8cff" /><stop offset="1" stopColor="#8f78f4" /></linearGradient>
          <linearGradient id="dn-l-n" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#2c5aa8" /><stop offset="1" stopColor="#1d3680" /></linearGradient>
          <linearGradient id="dn-r-n" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#4a41a0" /><stop offset="1" stopColor="#573a98" /></linearGradient>
          <mask id="dn-crescent"><rect x="-20" y="-20" width="40" height="40" fill="#fff" /><circle cx="7" cy="-3" r="10.5" fill="#000" /></mask>
        </defs>

        <g clipPath="url(#dn-dome)">
          <rect x="40" y="0" width="280" height="150" fill="url(#dn-sky)" />
          {/* stars come out as the night factor rises */}
          <g fill="#fff" style={{ ...fade, opacity: sky.night }}>
            {[[96, 70, 1.6], [120, 38, 1.2], [150, 24, 1.5], [214, 30, 1.3], [246, 52, 1.6], [262, 88, 1.2], [88, 104, 1.1], [190, 16, 1.2], [230, 100, 1]].map(([sx, sy, r]) => <circle key={`${sx}${sy}`} cx={sx} cy={sy} r={r} />)}
          </g>
          <rect x="40" y="70" width="280" height="70" fill="url(#dn-glow)" />   {/* the horizon glows at sunrise and sunset */}
          <g fill="#fff" opacity=".42"><ellipse cx="100" cy="104" rx="30" ry="5" /><ellipse cx="268" cy="96" rx="30" ry="5" /><ellipse cx="248" cy="102" rx="20" ry="4" /></g>
          <path d="M92 135 L146 88 Q153 82 160 88 L216 135 Z" fill="url(#dn-l-d)" style={{ ...fade, opacity: 1 - sky.night }} />
          <path d="M92 135 L146 88 Q153 82 160 88 L216 135 Z" fill="url(#dn-l-n)" style={{ ...fade, opacity: sky.night }} />
          <path d="M138 135 L205 58 Q214 46 223 58 L274 135 Z" fill="url(#dn-r-d)" style={{ ...fade, opacity: 1 - sky.night }} />
          <path d="M138 135 L205 58 Q214 46 223 58 L274 135 Z" fill="url(#dn-r-n)" style={{ ...fade, opacity: sky.night }} />
          <path d="M156 84 L160 88 L216 135 L170 135 Z" fill="#000" opacity=".14" />
          <path d="M214 47 L223 58 L274 135 L226 135 Z" fill="#000" opacity=".16" />
          <path d="M199 66 L205 58 Q214 46 223 58 L227 64 L218 60 L212 67 L205 61 Z" fill="#fff" opacity=".65" />   {/* snow cap */}
        </g>

        <path d={`M${CX - R} ${CY} A${R} ${R} 0 0 1 ${CX + R} ${CY}`} fill="none" stroke="#fff" strokeOpacity=".3" strokeDasharray="2 5" />
        {(day ? TICKS.day : TICKS.night).map((l, i) => { const [tx, ty] = at(i / 4), [lx, ly] = at(i / 4, R - 18); return (
          <g key={l + i}><circle cx={tx} cy={ty} r="2.6" fill="#fff" opacity=".8" /><text x={lx} y={ly + 3} textAnchor="middle" fontSize="9" fill="#fff" opacity=".8">{l}</text></g>) })}
        <path d={`M${CX - 130} ${CY} A130 130 0 0 1 ${CX + 130} ${CY}`} fill="none" stroke="#fff" strokeOpacity=".25" strokeWidth="1.5" />

        {/* the body: a rayed sun by day, a crescent moon by night. The dashed ring marks it as draggable. */}
        <g transform={`translate(${x} ${y})`} style={{ cursor: drag == null ? 'grab' : 'grabbing', touchAction: 'none' }} onPointerDown={grab}
          onPointerEnter={() => setHover(true)} onPointerLeave={() => setHover(false)}>
          <circle r="24" fill="transparent" />
          {day ? (
            <>
              <circle r="24" fill={hex(core)} opacity=".25" />
              {Array.from({ length: 10 }, (_, i) => { const a = (i / 10) * Math.PI * 2; return <line key={i} x1={Math.cos(a) * 16} y1={Math.sin(a) * 16} x2={Math.cos(a) * 21} y2={Math.sin(a) * 21} stroke={hex(core)} strokeWidth="2" strokeLinecap="round" /> })}
              <circle r="12" fill={hex(core)} />
            </>
          ) : (
            <>
              <circle r="22" fill="#dfe6ff" opacity=".18" />
              <circle r="13" fill="#f7e08a" mask="url(#dn-crescent)" />
            </>
          )}
          <circle r="20" fill="none" stroke="#fff" strokeOpacity={drag != null ? 0.9 : hover ? 0.75 : 0.4} strokeWidth="1.3" strokeDasharray={drag != null ? undefined : '3 4'} />
        </g>

        {/* the ground plate sits on the bottom edge of the screen and carries the time */}
        <path d="M24 150 V143 Q24 135 32 135 H328 Q336 135 336 143 V150 Z" fill="#161a21" />
        <text x="180" y="147" textAnchor="middle" fontSize="10.5" fontWeight="600" fill="#ECEEF1" style={{ fontVariantNumeric: 'tabular-nums' }}>
          {hhmm(hour)} <tspan fill={hex(sky.light)} dx="3">● {phaseName(hour)}</tspan>
        </text>
      </svg>
    </div>
  )
}
