// Day/night dial: static mountains, and a sun (06-18) or moon (18-06) travelling round them from the left end of the
// arc to the right. It follows the simulation clock; drag the sun or moon to set the time of day. Reaching the right
// end switches the scene from day to night (and back) and the next body starts again from the left.
import { useRef, useState } from 'react'
import { post, useLive } from './live'

const CX = 150, CY = 150, R = 62

/** Progress 0..1 along the current arc, and whether it is the day arc. */
function phase(hour: number) {
  const day = hour >= 6 && hour < 18
  return { day, p: day ? (hour - 6) / 12 : ((hour + 6) % 24) / 12 }
}
const hourOf = (day: boolean, p: number) => (day ? 6 + 12 * p : (18 + 12 * p) % 24)
const at = (p: number) => { const a = Math.PI * (1 - p); return [CX + R * Math.cos(a), CY - R * Math.sin(a)] as const }

export function DayNight() {
  const m = useLive(250)
  const t = m?.sim_time ? new Date(m.sim_time) : null
  const [drag, setDrag] = useState<number | null>(null)       // progress while the user holds the sun or moon
  const svg = useRef<SVGSVGElement>(null)
  if (!t) return null
  const clock = phase(t.getHours() + t.getMinutes() / 60)
  const day = clock.day
  const p = drag ?? clock.p
  const [x, y] = at(p)
  const hour = hourOf(day, p)
  const hh = String(Math.floor(hour)).padStart(2, '0'), mm = String(Math.round(((hour % 1) * 60) / 5) * 5 % 60).padStart(2, '0')

  const move = (e: React.PointerEvent) => {
    const s = svg.current!, pt = s.createSVGPoint()
    pt.x = e.clientX; pt.y = e.clientY
    const q = pt.matrixTransform(s.getScreenCTM()!.inverse())
    const a = Math.atan2(CY - q.y, q.x - CX)                  // angle round the mountains, 0 = right end, pi = left end
    setDrag(Math.min(1, Math.max(0, 1 - Math.min(Math.PI, Math.max(0, a)) / Math.PI)))
  }
  const release = async () => {
    if (drag == null) return
    const h = hourOf(day, drag)
    await post('/api/sim', { jump_to: `${String(Math.floor(h)).padStart(2, '0')}:${String(Math.round(((h % 1) * 60) / 5) * 5 % 60).padStart(2, '0')}` })
    setDrag(null)
  }
  const fade = { transition: 'opacity .9s ease' }

  return (
    <div className="daynight" aria-label={`${day ? 'Day' : 'Night'} ${hh}:${mm}`}>
      <svg ref={svg} viewBox="0 0 300 190" onPointerMove={(e) => drag != null && move(e)} onPointerUp={release} onPointerLeave={release}>
        <defs>
          <clipPath id="dn-dome"><circle cx="150" cy="92" r="84" /></clipPath>
          <linearGradient id="dn-sky-d" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#8fd2f8" /><stop offset="1" stopColor="#5fa9ee" /></linearGradient>
          <linearGradient id="dn-sky-n" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#1a2d5a" /><stop offset="1" stopColor="#2d3f86" /></linearGradient>
          <linearGradient id="dn-l-d" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#3aa3ea" /><stop offset="1" stopColor="#5a86f2" /></linearGradient>
          <linearGradient id="dn-r-d" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#7b8cff" /><stop offset="1" stopColor="#8f78f4" /></linearGradient>
          <linearGradient id="dn-l-n" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#3466b8" /><stop offset="1" stopColor="#233f90" /></linearGradient>
          <linearGradient id="dn-r-n" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#4d44a8" /><stop offset="1" stopColor="#5a3f9e" /></linearGradient>
          <mask id="dn-crescent"><rect x="-20" y="-20" width="40" height="40" fill="#fff" /><circle cx="6" cy="-3" r="10" fill="#000" /></mask>
        </defs>
        <g clipPath="url(#dn-dome)">
          <circle cx="150" cy="92" r="84" fill="url(#dn-sky-d)" style={{ ...fade, opacity: day ? 1 : 0 }} />
          <circle cx="150" cy="92" r="84" fill="url(#dn-sky-n)" style={{ ...fade, opacity: day ? 0 : 1 }} />
          <g style={{ ...fade, opacity: day ? 0 : 1 }} fill="#fff">
            {[[96, 52, 1.6], [112, 34, 1.2], [196, 46, 1.5], [214, 78, 1.2], [88, 96, 1.1], [172, 30, 1.2]].map(([sx, sy, r]) => <circle key={`${sx}${sy}`} cx={sx} cy={sy} r={r} opacity=".85" />)}
          </g>
          <path d="M60 160 L110 104 Q117 96 124 104 L178 160 Z" fill="url(#dn-l-d)" style={{ ...fade, opacity: day ? 1 : 0 }} />
          <path d="M60 160 L110 104 Q117 96 124 104 L178 160 Z" fill="url(#dn-l-n)" style={{ ...fade, opacity: day ? 0 : 1 }} />
          <path d="M112 160 L176 82 Q186 70 196 82 L246 160 Z" fill="url(#dn-r-d)" style={{ ...fade, opacity: day ? 1 : 0 }} />
          <path d="M112 160 L176 82 Q186 70 196 82 L246 160 Z" fill="url(#dn-r-n)" style={{ ...fade, opacity: day ? 0 : 1 }} />
          {/* the body: sun by day, moon by night, held and dragged by the user */}
          <g transform={`translate(${x} ${y})`} style={{ cursor: drag == null ? 'grab' : 'grabbing', touchAction: 'none' }}
            onPointerDown={(e) => { (e.currentTarget as SVGGElement).ownerSVGElement!.setPointerCapture(e.pointerId); setDrag(clock.p) }}>
            <circle r="22" fill="transparent" />
            {day
              ? <><circle r="18" fill="#fff6c8" opacity=".35" /><circle r="12" fill="#fff4c2" /></>
              : <circle r="12" fill="#f7da6a" mask="url(#dn-crescent)" />}
          </g>
        </g>
        <path d={`M${CX - R} ${CY} A${R} ${R} 0 0 1 ${CX + R} ${CY}`} fill="none" stroke="#fff" strokeOpacity=".22" strokeDasharray="2 5" />
        <g fill="#fff" opacity=".5"><ellipse cx="86" cy="126" rx="34" ry="5" /><ellipse cx="206" cy="138" rx="40" ry="5" /></g>
        <rect x="36" y="160" width="228" height="5" rx="2.5" fill={day ? '#2aa8e0' : '#23478f'} style={{ transition: 'fill .9s' }} />
      </svg>
      <div className="dn-time"><b>{hh}:{mm}</b><span>{day ? 'Day' : 'Night'}</span></div>
    </div>
  )
}
