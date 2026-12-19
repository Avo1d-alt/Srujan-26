// Shared pieces of the three hardware scenes (single node box, combined circuit, water-quality workbench): the selection store,
// smooth water pipes with a pour into a glass, and wires laid flat on the board in right-angle bundles.
import { Html } from '@react-three/drei'
import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react'
import * as THREE from 'three'
import type { V3 } from './layout'
import type { QualityState } from './qualityTypes'
import { lowGpu } from './SceneBoundary'

// ---- selection state shared between the 3D scene and the 2D panel (hover, click-to-focus, tour, exploded view)
export const hw = { sel: null as string | null, hover: null as string | null, labels: false }
let snap = { ...hw }
const subs = new Set<() => void>()
export function setHw(p: Partial<typeof hw>) { Object.assign(hw, p); snap = { ...hw }; subs.forEach((f) => f()) }
export const useHw = () => useSyncExternalStore((cb) => { subs.add(cb); return () => { subs.delete(cb) } }, () => snap)


/** A centre line whose corners are rounded into smooth bends, as the campus pipes are. */
export function bend(path: V3[], radius = 1.1) {
  const P = path.map((p) => new THREE.Vector3(...p))
  const c = new THREE.CurvePath<THREE.Vector3>()
  let cur = P[0].clone()
  for (let i = 1; i < P.length - 1; i++) {
    const a = P[i - 1], b = P[i], d = P[i + 1]
    const r = Math.min(radius, a.distanceTo(b) * .45, b.distanceTo(d) * .45)
    const p1 = b.clone().add(a.clone().sub(b).normalize().multiplyScalar(r))
    const p2 = b.clone().add(d.clone().sub(b).normalize().multiplyScalar(r))
    if (cur.distanceTo(p1) > 1e-4) c.add(new THREE.LineCurve3(cur.clone(), p1))
    c.add(new THREE.QuadraticBezierCurve3(p1, b.clone(), p2))
    cur = p2
  }
  c.add(new THREE.LineCurve3(cur, P[P.length - 1].clone()))
  return c
}

/** What the sample looks like: clear, muddy, salty or warm, taken from the live station reading. */
export function sampleLook(q?: QualityState) {
  const muddy = !!q && ((q.reading.turbidity_ntu ?? 0) > q.limits.turbidity_ntu || q.preset === 'muddy')
  if (muddy) return { name: 'MUDDY', water: '#9f804c', foam: '#d3bd8f' }
  if (q?.preset === 'salty') return { name: 'SALTY', water: '#8ec9cf', foam: '#eaf8f8' }
  if (q?.preset === 'warm') return { name: 'WARM', water: '#79c3b0', foam: '#e2f6f0' }
  return { name: 'CLEAR', water: '#58b6d0', foam: '#dff4fb' }
}

/** A transparent pipe with a water body and moving droplets; both follow the live state. */
export function WaterPipe({ points, radius = 0.3, flowing, filled, color }: { points: V3[]; radius?: number; flowing: () => boolean; filled: () => boolean; color: () => string }) {
  const curve = useMemo(() => bend(points), [points])
  const shell = useMemo(() => new THREE.TubeGeometry(curve, 96, radius, 16), [curve, radius])
  const body = useMemo(() => new THREE.TubeGeometry(curve, 96, radius * 0.78, 14), [curve, radius])
  useEffect(() => () => { shell.dispose(); body.dispose() }, [shell, body])
  const bodyMesh = useRef<THREE.Mesh>(null!)
  const bodyMat = useRef<THREE.MeshStandardMaterial>(null!)
  const dots = useRef<THREE.InstancedMesh>(null!)
  const dotMat = useRef<THREE.MeshBasicMaterial>(null!)
  const phase = useRef(0)
  const tmp = useMemo(() => ({ m: new THREE.Matrix4(), q: new THREE.Quaternion(), s: new THREE.Vector3() }), [])
  const N = 18
  useFrame((_, dt) => {
    const on = flowing(), full = filled()
    bodyMesh.current.visible = full
    const col = color()
    bodyMat.current.color.set(col)
    dotMat.current.color.set(col).offsetHSL(0, 0, 0.22)
    if (on) phase.current = (phase.current + dt * 0.22) % 1
    for (let i = 0; i < N; i++) {
      tmp.s.setScalar(on ? 1 : 0.0001)
      dots.current.setMatrixAt(i, tmp.m.compose(curve.getPointAt((i / N + phase.current) % 1), tmp.q, tmp.s))
    }
    dots.current.instanceMatrix.needsUpdate = true
  })
  return <group>
    <mesh geometry={shell}><meshStandardMaterial color="#cfe2f2" transparent opacity={0.3} roughness={0.15} depthWrite={false} side={THREE.DoubleSide} /></mesh>
    <mesh ref={bodyMesh} geometry={body}><meshStandardMaterial ref={bodyMat} color="#58b6d0" transparent opacity={0.72} roughness={0.2} /></mesh>
    <instancedMesh ref={dots} args={[undefined, undefined, N]} frustumCulled={false}>
      <sphereGeometry args={[radius * 0.5, 10, 10]} /><meshBasicMaterial ref={dotMat} toneMapped={false} />
    </instancedMesh>
  </group>
}

/** The falling stream from the inlet spout into the glass, with splash droplets and ripples where it lands. */
export function Pour({ at, surfaceY: surfaceIn, on, color, foam }: { at: V3; surfaceY: number | (() => number); on: () => boolean; color: () => string; foam: () => string }) {
  const stream = useRef<THREE.Mesh>(null!)
  const streamMat = useRef<THREE.MeshStandardMaterial>(null!)
  const pts = useRef<THREE.Points>(null!)
  const ptsMat = useRef<THREE.PointsMaterial>(null!)
  const rings = useRef<(THREE.Mesh | null)[]>([])
  const N = lowGpu ? 12 : 30
  const st = useMemo(() => ({ pos: new Float32Array(N * 3), vel: new Float32Array(N * 3), alive: new Uint8Array(N), ring: [0, 0.5] }), [N])
  useFrame((_, dt) => {
    const d = Math.min(dt, 0.05), flowing = on()
    const surfaceY = typeof surfaceIn === 'function' ? surfaceIn() : surfaceIn
    const h = at[1] - surfaceY
    stream.current.visible = flowing
    if (flowing) { stream.current.scale.set(1, h, 1); stream.current.position.set(at[0], surfaceY + h / 2, at[2]); streamMat.current.color.set(color()) }
    ptsMat.current.color.set(foam())
    for (let i = 0; i < N; i++) {
      if (st.alive[i]) {
        st.vel[i * 3 + 1] -= 9.8 * d
        for (let k = 0; k < 3; k++) st.pos[i * 3 + k] += st.vel[i * 3 + k] * d
        if (st.pos[i * 3 + 1] < surfaceY) st.alive[i] = 0
      } else if (flowing && Math.random() < 0.35) {
        const a = Math.random() * Math.PI * 2, sp = 0.3 + Math.random() * 0.7
        st.alive[i] = 1
        st.pos[i * 3] = at[0] + Math.cos(a) * 0.08; st.pos[i * 3 + 1] = surfaceY; st.pos[i * 3 + 2] = at[2] + Math.sin(a) * 0.08
        st.vel[i * 3] = Math.cos(a) * sp; st.vel[i * 3 + 1] = 1.4 + Math.random() * 1.6; st.vel[i * 3 + 2] = Math.sin(a) * sp
      } else st.pos[i * 3 + 1] = -50
    }
    ;((pts.current.geometry as THREE.BufferGeometry).attributes.position as THREE.BufferAttribute).needsUpdate = true
    rings.current.forEach((m, i) => {
      if (!m) return
      m.visible = flowing
      if (!flowing) return
      st.ring[i] = (st.ring[i] + d * 0.8) % 1
      const r = 0.1 + st.ring[i] * 0.6
      m.scale.set(r, r, r); m.position.set(at[0], surfaceY + 0.02, at[2])
      ;(m.material as THREE.MeshBasicMaterial).opacity = (1 - st.ring[i]) * 0.55
    })
  })
  return <group>
    <mesh ref={stream} renderOrder={4}><cylinderGeometry args={[0.1, 0.075, 1, 10, 1, true]} /><meshStandardMaterial ref={streamMat} transparent opacity={0.8} roughness={0.1} depthWrite={false} /></mesh>
    <points ref={pts} frustumCulled={false} renderOrder={5}>
      <bufferGeometry><bufferAttribute attach="attributes-position" args={[st.pos, 3]} /></bufferGeometry>
      <pointsMaterial ref={ptsMat} size={0.1} sizeAttenuation transparent opacity={0.9} depthWrite={false} />
    </points>
    {[0, 1].map((i) => <mesh key={i} ref={(m) => { rings.current[i] = m }} rotation={[-Math.PI / 2, 0, 0]} renderOrder={4}><ringGeometry args={[0.85, 1, 32]} /><meshBasicMaterial color="#eaf8f8" transparent depthWrite={false} /></mesh>)}
  </group>
}

// ---- wires: laid flat on the board in right-angle runs, bundled side by side -----------------------------------------
export type P2 = [number, number]
export type Wire = { id: string; parts?: string[]; label?: string; color: string; pts: V3[]; dir?: 1 | -1; r?: number }

/** Shifts a right-angle polyline sideways by d (to the left of the direction of travel), mitring the corners. */
export function offsetPoly(pts: P2[], d: number): P2[] {
  const n = (a: P2, b: P2): P2 => { const dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz) || 1; return [-dz / l, dx / l] }
  return pts.map((p, i) => {
    const n1 = i > 0 ? n(pts[i - 1], p) : null, n2 = i < pts.length - 1 ? n(p, pts[i + 1]) : null
    if (!n1) return [p[0] + n2![0] * d, p[1] + n2![1] * d]
    if (!n2) return [p[0] + n1[0] * d, p[1] + n1[1] * d]
    const k = d / (1 + n1[0] * n2[0] + n1[1] * n2[1])
    return [p[0] + (n1[0] + n2[0]) * k, p[1] + (n1[1] + n2[1]) * k]
  })
}
/** A run on the board: rises from the pin at height h0, lies on the board, rises to the pin at height h1. */
export function onBoard(pts: P2[], h0: number | null, h1: number | null, lane: number): V3[] {
  const y = 0.06 + lane * 0.025
  const out: V3[] = []
  if (h0 != null) out.push([pts[0][0], h0, pts[0][1]])
  pts.forEach(([x, z]) => out.push([x, y, z]))
  if (h1 != null) out.push([pts[pts.length - 1][0], h1, pts[pts.length - 1][1]])
  return out
}
export type Strand = { k: string; label?: string; color: string }
/** Several wires of one device laid next to each other along the same route, 0.13 apart. */
export function bundle(id: string, pts: P2[], h0: number | null, h1: number | null, lane: number, strands: Strand[], parts: string[], dir: 1 | -1 = 1): Wire[] {
  return strands.map((st, i) => ({ id: `${id}-${st.k}`, parts, label: st.label, color: st.color, dir, pts: onBoard(i ? offsetPoly(pts, i * 0.13) : pts, h0, h1, lane) }))
}

/** One cable: a thin tube with rounded corners and a signal dot running along it. */
function Cable({ w, labelOn }: { w: Wire; labelOn: boolean }) {
  const curve = useMemo(() => bend(w.pts, 0.22), [w.pts])
  const geo = useMemo(() => new THREE.TubeGeometry(curve, Math.max(24, Math.round(curve.getLength() * 6)), w.r ?? 0.035, 6, false), [curve])
  useEffect(() => () => geo.dispose(), [geo])
  const dots = useRef<THREE.InstancedMesh>(null!)
  const t = useRef(Math.random())
  const tmp = useMemo(() => ({ m: new THREE.Matrix4(), q: new THREE.Quaternion(), s: new THREE.Vector3(0.9, 0.9, 0.9) }), [])
  const N = Math.max(2, Math.round(curve.getLength() / 5))
  useFrame((_, dt) => {
    t.current = (t.current + dt * 0.3 / Math.max(1, curve.getLength() / 8)) % 1
    for (let i = 0; i < N; i++) {
      const u = (i / N + t.current) % 1
      dots.current.setMatrixAt(i, tmp.m.compose(curve.getPointAt(w.dir === -1 ? 1 - u : u), tmp.q, tmp.s))
    }
    dots.current.instanceMatrix.needsUpdate = true
  })
  const mid = curve.getPointAt(0.5)
  return <group>
    <mesh geometry={geo}><meshStandardMaterial color={w.color} roughness={0.55} /></mesh>
    <instancedMesh ref={dots} args={[undefined, undefined, N]} frustumCulled={false}><sphereGeometry args={[(w.r ?? 0.035) * 1.7, 8, 8]} /><meshBasicMaterial color="#f2fff6" toneMapped={false} /></instancedMesh>
    {labelOn && w.label && <Html position={[mid.x, mid.y + 0.5, mid.z]} center zIndexRange={[10, 0]}><div className="wtag" style={{ borderColor: w.color }}>{w.label}</div></Html>}
  </group>
}
export function Wires({ wires, sel }: { wires: Wire[]; sel?: string | null }) {
  const hs = useHw()
  return <>{wires.map((w) => <Cable key={w.id} w={w} labelOn={hs.labels || !!w.parts?.some((id) => id === (sel === undefined ? hs.sel : sel))} />)}</>
}

export const SIG = '#d9b73a', ANA = '#3fa7a2', I2C = '#8f7fd6', V12 = '#d9534a', V5 = '#e08a3c', GND = '#2a2f33', PROBE = '#3a4448'
export const P5: Strand = { k: '5v', color: V5 }, PG: Strand = { k: 'gnd', color: GND }


// ---- the single node box as a working float-controlled tank: fills while the valve is open, the ESP32 shuts the valve at the top
// of the band and opens it again at the bottom (same band as the campus pumps: close at 95 %, open at 70 %).
export const HW_LOW = 70, HW_HIGH = 95
export const hwSim = { mode: 'sim' as 'sim' | 'live', active: false, supply: true, level: 62, open: true, flow: 0, pressure: 3.1, ids: { flow: '', pressure: '', level: '' }, cycles: 0 }
export function stepSim(dt: number, t: number) {
  const flowing = hwSim.open && hwSim.supply       // water only moves while the valve is open AND the pump is inside its supply window
  if (flowing) hwSim.level += 4.6 * dt
  hwSim.level = Math.max(0, hwSim.level - 1.5 * dt)  // the taps keep drawing water
  if (hwSim.open && hwSim.level >= HW_HIGH) { hwSim.open = false; hwSim.cycles++ }   // full: relay drops, valve closes
  else if (!hwSim.open && hwSim.level <= HW_LOW) hwSim.open = true                   // low: relay pulls in, valve opens
  hwSim.level = Math.min(100, hwSim.level)
  hwSim.flow = flowing ? 17.5 + Math.sin(t * 3) * 0.6 : 0
  hwSim.pressure = flowing ? 2.55 + Math.sin(t * 2.3) * 0.05 : hwSim.supply ? 3.1 : 0
}
