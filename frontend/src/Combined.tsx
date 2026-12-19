// View 4: both circuits on one board, as one working process. Source water comes in along the pipe (flow, pressure and the line
// valve watch it), is poured into a glass sampling chamber where the TDS, turbidity and temperature probes sit, and only leaves
// through the V-Q valve while the quality is good. One ESP32 reads every sensor and drives both valves through two relays.
// Every wire is drawn between real pins and labelled with what it carries.
import { Html } from '@react-three/drei'
import { useFrame, useThree } from '@react-three/fiber'
import type { CameraControls } from '@react-three/drei'
import { useEffect, useMemo, useRef } from 'react'
import * as THREE from 'three'
import { Box, Module, Solenoid, WaterTank } from './QualityScene'
import { Esp32, FlowSensor, LevelSensor, Oled, Part, PressureSensor, Relay, Valve, setHw, useHw, val } from './Hardware'
import type { Node, V3 } from './layout'
import { live, useLive } from './live'
import type { QualityState } from './qualityTypes'
import { lowGpu } from './SceneBoundary'

const JAR: V3 = [5, 0, -2.6]
const AT: Record<string, V3> = {
  esp32: [0, 0.3, 1.5], oled: [0, 0.2, 5], flow: [-12.5, 0.6, -2.6], pressure: [-9.3, 1, -2.6], valve: [-4.5, 0.8, -2.6],
  relay: [-5, 0.3, 3.5], level: [16, 1.5, -2.6], tds: [4.8, 0.2, 1], turbidity: [8.6, 0.2, 1],
  temperature: [JAR[0], 1, JAR[2]], qvalve: [10.5, 0.8, -2.6], qrelay: [14, 0.3, 3.5],
}
export const COMBINED_CAMERA: [number, number, number, number, number, number] = [2, 36, 19, 1, 0, -0.6]
const GRID = '#b7c5b6'
const PIPE_Y = 0.6, PIPE_Z = -2.6

/** A centre line whose corners are rounded into smooth bends, as the campus pipes are. */
function bend(path: V3[], radius = 1.1) {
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
function sampleLook(q?: QualityState) {
  const muddy = !!q && ((q.reading.turbidity_ntu ?? 0) > q.limits.turbidity_ntu || q.preset === 'muddy')
  if (muddy) return { name: 'MUDDY', water: '#9f804c', foam: '#d3bd8f' }
  if (q?.preset === 'salty') return { name: 'SALTY', water: '#8ec9cf', foam: '#eaf8f8' }
  if (q?.preset === 'warm') return { name: 'WARM', water: '#79c3b0', foam: '#e2f6f0' }
  return { name: 'CLEAR', water: '#58b6d0', foam: '#dff4fb' }
}

/** A transparent pipe with a water body and moving droplets; both follow the live state. */
function WaterPipe({ points, radius = 0.3, flowing, filled, color }: { points: V3[]; radius?: number; flowing: () => boolean; filled: () => boolean; color: () => string }) {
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
function Pour({ at, surfaceY, on, color, foam }: { at: V3; surfaceY: number; on: () => boolean; color: () => string; foam: () => string }) {
  const stream = useRef<THREE.Mesh>(null!)
  const streamMat = useRef<THREE.MeshStandardMaterial>(null!)
  const pts = useRef<THREE.Points>(null!)
  const ptsMat = useRef<THREE.PointsMaterial>(null!)
  const rings = useRef<(THREE.Mesh | null)[]>([])
  const N = lowGpu ? 12 : 30
  const st = useMemo(() => ({ pos: new Float32Array(N * 3), vel: new Float32Array(N * 3), alive: new Uint8Array(N), ring: [0, 0.5] }), [N])
  useFrame((_, dt) => {
    const d = Math.min(dt, 0.05), flowing = on()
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
type P2 = [number, number]
type Wire = { id: string; parts?: string[]; label?: string; color: string; pts: V3[]; dir?: 1 | -1 }

/** Shifts a right-angle polyline sideways by d (to the left of the direction of travel), mitring the corners. */
function offsetPoly(pts: P2[], d: number): P2[] {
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
function onBoard(pts: P2[], h0: number | null, h1: number | null, lane: number): V3[] {
  const y = 0.06 + lane * 0.025
  const out: V3[] = []
  if (h0 != null) out.push([pts[0][0], h0, pts[0][1]])
  pts.forEach(([x, z]) => out.push([x, y, z]))
  if (h1 != null) out.push([pts[pts.length - 1][0], h1, pts[pts.length - 1][1]])
  return out
}
type Strand = { k: string; label?: string; color: string }
/** Several wires of one device laid next to each other along the same route, 0.13 apart. */
function bundle(id: string, pts: P2[], h0: number | null, h1: number | null, lane: number, strands: Strand[], parts: string[], dir: 1 | -1 = 1): Wire[] {
  return strands.map((st, i) => ({ id: `${id}-${st.k}`, parts, label: st.label, color: st.color, dir, pts: onBoard(i ? offsetPoly(pts, i * 0.13) : pts, h0, h1, lane) }))
}

/** One cable: a thin tube with rounded corners and a signal dot running along it. */
function Cable({ w, labelOn }: { w: Wire; labelOn: boolean }) {
  const curve = useMemo(() => bend(w.pts, 0.22), [w.pts])
  const geo = useMemo(() => new THREE.TubeGeometry(curve, Math.max(24, Math.round(curve.getLength() * 6)), 0.035, 6, false), [curve])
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
    <instancedMesh ref={dots} args={[undefined, undefined, N]} frustumCulled={false}><sphereGeometry args={[0.06, 8, 8]} /><meshBasicMaterial color="#f2fff6" toneMapped={false} /></instancedMesh>
    {labelOn && w.label && <Html position={[mid.x, mid.y + 0.5, mid.z]} center zIndexRange={[10, 0]}><div className="wtag" style={{ borderColor: w.color }}>{w.label}</div></Html>}
  </group>
}
function Wires({ wires }: { wires: Wire[] }) {
  const hs = useHw()
  return <>{wires.map((w) => <Cable key={w.id} w={w} labelOn={hs.labels || !!w.parts?.some((id) => id === hs.hover || id === hs.sel)} />)}</>
}

const SIG = '#d9b73a', ANA = '#3fa7a2', I2C = '#8f7fd6', V12 = '#d9534a', V5 = '#e08a3c', GND = '#2a2f33', PROBE = '#3a4448'
const P5: Strand = { k: '5v', color: V5 }, PG: Strand = { k: 'gnd', color: GND }

export function Combined({ node }: { node: Node }) {
  const controls = useThree((st) => st.controls) as CameraControls | null
  const s = useHw()
  const m = useLive(400)
  const q = m?.quality as QualityState | undefined
  useEffect(() => {
    if (!controls) return
    if (s.sel && AT[s.sel]) { const p = AT[s.sel]; controls.setLookAt(p[0] + 4, p[1] + 6, p[2] + 6, ...p, true) }
    else controls.setLookAt(...COMBINED_CAMERA, true)
  }, [s.sel, controls])
  useEffect(() => () => { setHw({ sel: null, hover: null }); document.body.style.cursor = '' }, [])

  const look = sampleLook(q)
  const lineClosed = () => (node.valve ? live.msg?.valves[node.valve] === 'CLOSED' : live.msg?.pump === 'OFF')
  const lineFlowing = () => !lineClosed() && live.msg?.pump !== 'OFF' && !live.msg?.paused   // the water path shows the supply being on, not the (night-time tiny) demand
  const qOpen = () => live.msg?.quality?.valve !== 'CLOSED'
  const outFlowing = () => qOpen() && lineFlowing() && !!live.msg?.quality
  const waterColor = () => sampleLook(live.msg?.quality as QualityState | undefined).water
  const foamColor = () => sampleLook(live.msg?.quality as QualityState | undefined).foam
  const verdict = !q ? '…' : q.valve === 'CLOSED' ? 'REJECTED · V-Q CLOSED' : 'GOOD · V-Q OPEN'

  // the whole water path as one line: source → sensors → line valve → over the glass → drain → V-Q valve → campus tank
  const spout: V3 = [JAR[0], 2.75, JAR[2] - 0.85]
  const inletPipe: V3[] = [[-17, PIPE_Y, PIPE_Z], [2.3, PIPE_Y, PIPE_Z], [2.3, 3.5, PIPE_Z], [JAR[0], 3.5, PIPE_Z], [JAR[0], 3.5, spout[2]], spout]
  const drainPipe: V3[] = [[JAR[0] + 0.95, PIPE_Y, PIPE_Z], [8.8, PIPE_Y, PIPE_Z]]
  const outPipe: V3[] = [[12.2, PIPE_Y, PIPE_Z], [14.95, PIPE_Y, PIPE_Z]]

  const wires = useMemo<Wire[]>(() => {
    const B = 0.34, F = 2.45                       // header height; ESP32 back and front edges
    const w: Wire[] = [
      // sensors on the water line, behind the pipe, then under it through the gap and into the back edge of the ESP32
      ...bundle('pressure', [[-8.5, -3.3], [-8.5, -3.5], [-2.5, -3.5], [-2.5, -1.0], [-1.6, -1.0], [-1.6, 0.55]], 2.7, B, 1,
        [{ k: 'sig', label: 'GPIO32 · pressure', color: ANA }, P5, PG], ['esp32', 'pressure']),
      ...bundle('flow', [[-11.2, -3.4], [-11.2, -4.15], [-1.7, -4.15], [-1.7, -1.5], [-1.1, -1.5], [-1.1, 0.55]], 1.9, B, 2,
        [{ k: 'sig', label: 'GPIO27 · flow pulses', color: SIG }, P5, PG], ['esp32', 'flow']),
      // probe cables leave the glass over its front rim, then lie on the board to their interface boards and the ESP32
      ...bundle('tds', [[3.45, 1.0], [3.45, -0.05], [1.5, -0.05], [1.5, 0.55]], 0.4, B, 3, [{ k: 'sig', label: 'GPIO34 · TDS', color: ANA }, P5, PG], ['esp32', 'tds']),
      ...bundle('turb', [[7.25, 1.0], [7.25, -0.6], [0.95, -0.6], [0.95, 0.55]], 0.4, B, 4, [{ k: 'sig', label: 'GPIO35 · turbidity (10k/20k divider)', color: ANA }, P5, PG], ['esp32', 'turbidity']),
      ...bundle('ds18', [[5.9, -1.3], [5.9, -1.15], [0.4, -1.15], [0.4, 0.55]], null, B, 5, [{ k: 'dq', label: 'GPIO4 · DS18B20 (4.7k pull-up)', color: SIG }, P5, PG], ['esp32', 'temperature']),
      { id: 'cable-tds', parts: ['tds', 'temperature'], label: 'TDS probe cable', color: PROBE, pts: [[4.55, 2.95, -2.45], [4.55, 3.25, -2.45], [4.4, 3.25, -1.3], [4.4, 0.07, -1.3], [4.4, 0.07, 0.15]] },
      { id: 'cable-turb', parts: ['turbidity', 'temperature'], label: 'turbidity probe cable', color: PROBE, pts: [[5.2, 1.45, -2.0], [5.2, 2.95, -2.0], [5.1, 2.95, -1.3], [5.1, 0.07, -1.3], [5.1, 0.07, -1.0], [8.2, 0.07, -1.0], [8.2, 0.07, 0.15]] },
      { id: 'cable-ds', parts: ['temperature'], label: 'DS18B20 cable', color: PROBE, pts: [[5.45, 2.6, -2.8], [5.45, 3.0, -2.8], [5.9, 3.0, -1.3], [5.9, 0.07, -1.3]] },
      // screen and relays hang off the front and sides of the ESP32
      ...bundle('oled', [[-0.7, F], [-0.7, 4.05]], B, 0.3, 1, [{ k: 'gnd', color: GND }, { k: '5v', color: V5 }, { k: 'scl', label: 'GPIO22 · SCL', color: I2C }, { k: 'sda', label: 'GPIO21 · SDA', color: I2C }], ['esp32', 'oled'], -1),
      ...bundle('relay1', [[-1.9, 2.1], [-6.5, 2.1], [-6.5, 3.4]], B, 0.45, 2, [{ k: 'in', label: 'GPIO26 → line relay IN', color: SIG }, P5, PG], ['esp32', 'relay'], -1),
      ...bundle('relay2', [[1.9, 2.1], [12.4, 2.1], [12.4, 3.4]], B, 0.45, 3, [{ k: 'in', label: 'GPIO25 → V-Q relay IN', color: SIG }, P5, PG], ['esp32', 'qrelay'], -1),
      // 12 V loop: supply → relay contact → valve coil → ground
      ...bundle('psu-r1', [[6.9, 4.8], [6.9, 3.5], [-3.4, 3.5]], 1.1, 0.5, 4, [{ k: '12v', label: '+12 V → line relay COM', color: V12 }], ['relay']),
      ...bundle('psu-r2', [[7.1, 4.8], [7.1, 4.6], [15.7, 4.6], [15.7, 3.7]], 1.1, 0.5, 5, [{ k: '12v', label: '+12 V → V-Q relay COM', color: V12 }], ['qrelay']),
      ...bundle('r1-v', [[-3.4, 3.8], [-3.1, 3.8], [-3.1, -2.2], [-4.0, -2.2]], 0.5, 1.3, 6, [{ k: '12v', label: 'relay NO → line valve +', color: V12 }], ['relay', 'valve']),
      ...bundle('r2-v', [[15.7, 3.3], [13.1, 3.3], [13.1, -1.9], [10.75, -1.9], [10.75, -2.25]], 0.5, 1.3, 7, [{ k: '12v', label: 'relay NO → V-Q valve +', color: V12 }], ['qrelay', 'qvalve']),
      ...bundle('v1-gnd', [[-4.6, -3.0], [-4.6, -6.8]], 1.3, 0.12, 6, [{ k: 'gnd', label: 'line valve − → GND rail', color: GND }], ['valve']),
      ...bundle('v2-gnd', [[10.4, -3.0], [10.4, -6.8]], 1.3, 0.12, 6, [{ k: 'gnd', label: 'V-Q valve − → GND rail', color: GND }], ['qvalve']),
      ...bundle('psu-gnd', [[8.1, 4.8], [8.1, 4.2], [1.85, 4.2], [1.85, F]], 1.1, B, 7, [{ k: 'gnd', label: 'PSU − → ESP32 GND', color: GND }], ['esp32', 'qrelay']),
      ...bundle('esp-gnd', [[-0.4, 0.55], [-0.4, -6.8]], B, 0.12, 7, [{ k: 'gnd', label: 'ESP32 GND → common GND rail', color: GND }], ['esp32'], -1),
    ]
    if (node.level) {
      w.push({ id: 'cable-level', parts: ['level', 'esp32'], label: 'level sensor cable', color: PROBE, pts: [[16, 3.7, -2.6], [16, 4.0, -2.6], [15.9, 4.0, -1.3], [15.9, 0.07, -1.3]] },
        ...bundle('level', [[15.9, -1.3], [15.9, 6.4], [1.3, 6.4], [1.3, F]], null, B, 0, [{ k: 'echo', label: 'GPIO18 · ECHO (5 V → divider)', color: SIG }, { k: 'trig', label: 'GPIO5 · TRIG', color: SIG }, P5, PG], ['esp32', 'level']))
    }
    return w
  }, [node.level])

  return (
    <group>
      <group onClick={() => setHw({ sel: null })}>
        <Box at={[0, -0.3, 0]} size={[35, 0.35, 15]} color="#d7dfd7" />
        {Array.from({ length: 36 }, (_, i) => <Box key={i} at={[-17.5 + i, -0.115, 0]} size={[0.008, 0.002, 14.8]} color={GRID} />)}
        {Array.from({ length: 15 }, (_, i) => <Box key={i} at={[0, -0.113, -7 + i]} size={[34.8, 0.002, 0.008]} color={GRID} />)}
        {/* common ground rail along the back edge */}
        <Box at={[0, 0.06, -6.8]} size={[33, 0.1, 0.22]} color="#2a2f33" />
      </group>
      <Html position={[14.5, 0.6, -6.8]} center><div className="wtag" style={{ borderColor: GND }}>COMMON GND RAIL</div></Html>

      <Part id="esp32"><Esp32 at={[0, 0, 1.5]} /></Part>
      <Part id="oled"><Oled node={node} at={[0, 0, 5]} lines={() => [
        `${node.flow} ${val(node.flow).toFixed(1)} L/min`, `${val(node.pressure).toFixed(2)} bar`,
        `TDS ${live.msg?.quality?.reading.tds_ppm ?? '-'} NTU ${live.msg?.quality?.reading.turbidity_ntu ?? '-'}`, `V-Q ${live.msg?.quality?.valve ?? '-'}`]} /></Part>

      {/* 1. source water arrives: the sensors sit on the same pipe the water flows through */}
      <group position={[-7.5, 0, 0]}>
        <Part id="flow"><FlowSensor node={node} /></Part>
        <Part id="pressure"><PressureSensor node={node} /></Part>
        <Part id="valve"><Valve node={node} /></Part>
      </group>
      <Part id="relay"><Relay node={node} at={[-5, 0, 3.5]} /></Part>

      {/* 2. the pipe climbs over the glass and pours the water in */}
      <WaterPipe points={inletPipe} flowing={lineFlowing} filled={() => !lineClosed() && live.msg?.pump !== 'OFF'} color={waterColor} />
      <Pour at={spout} surfaceY={1.72} on={lineFlowing} color={waterColor} foam={foamColor} />

      {/* 3. the sampling glass with the TDS, turbidity and temperature probes */}
      {q && <Part id="temperature"><group position={JAR}><WaterTank q={q} running /></group></Part>}
      <Part id="tds"><Module at={AT.tds.map((v, i) => (i === 1 ? 0 : v)) as V3} title="TDS METER V1.0" /></Part>
      <Part id="turbidity"><Module at={AT.turbidity.map((v, i) => (i === 1 ? 0 : v)) as V3} title="TURBIDITY INTERFACE" turbidity /></Part>

      {/* 4. the verdict: only good water gets past the V-Q valve and into the campus tank, whose level the ultrasonic sensor reads */}
      <WaterPipe points={drainPipe} flowing={outFlowing} filled={() => !!live.msg?.quality} color={waterColor} />
      <Part id="qvalve"><group position={[10.5, 0.25, PIPE_Z]}><Solenoid closed={q?.valve === 'CLOSED'} running /></group></Part>
      <WaterPipe points={outPipe} flowing={outFlowing} filled={outFlowing} color={waterColor} />
      {node.level && <group position={[9, 0, -3.2]}><Part id="level"><LevelSensor node={node} /></Part></group>}
      <Part id="qrelay"><Relay node={node} at={[14, 0, 3.5]} closedNow={() => live.msg?.quality?.valve === 'CLOSED'} /></Part>

      {/* 12 V supply for both valves */}
      <group position={[7.5, 0, 5.6]}>
        <Box at={[0, 0.55, 0]} size={[2.4, 1.1, 1.5]} color="#3b4650" />
        <Box at={[0, 1.12, 0]} size={[2.2, 0.06, 1.3]} color="#59656f" />
      </group>
      <Html position={[7.5, 1.9, 5.6]} center><div className="wtag" style={{ borderColor: V12 }}>12 V DC SUPPLY</div></Html>

      {/* labels along the water path */}
      <Html position={[-15.2, 1.7, PIPE_Z]} center><div className="wtag" style={{ borderColor: '#38BDD1' }}>① SOURCE WATER IN →</div></Html>
      <Html position={[JAR[0], 4.0, JAR[2] - 0.6]} center><div className="wtag" style={{ borderColor: '#38BDD1' }}>② SAMPLING GLASS · {look.name}</div></Html>
      <Html position={[10.5, 2.7, PIPE_Z]} center><div className="wtag" style={{ borderColor: q?.valve === 'CLOSED' ? V12 : '#3FD3BE' }}>③ {verdict}</div></Html>
      <Html position={[16, 4.9, PIPE_Z]} center><div className="wtag" style={{ borderColor: '#38BDD1' }}>④ CAMPUS TANK</div></Html>

      <Wires wires={wires} />
    </group>
  )
}
