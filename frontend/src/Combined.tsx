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
import { Current, Esp32, FlowSensor, LevelSensor, MiniPipe, Oled, Part, PressureSensor, Relay, Valve, setHw, useHw, val } from './Hardware'
import type { Node, V3 } from './layout'
import { live, useLive } from './live'
import type { QualityState } from './qualityTypes'
import { lowGpu } from './SceneBoundary'

const JAR: V3 = [5, 0, -2.6]
const AT: Record<string, V3> = {
  esp32: [0, 0.3, 1.5], oled: [0, 0.2, 5], flow: [-12.5, 0.6, -2.6], pressure: [-9.3, 1, -2.6], valve: [-4.5, 0.8, -2.6],
  relay: [-5, 0.3, 3.5], level: [-7.5, 1.5, 4.4], tds: [4.8, 0.2, 1], turbidity: [8.6, 0.2, 1],
  temperature: [JAR[0], 1, JAR[2]], qvalve: [10.5, 0.8, -2.6], qrelay: [14, 0.3, 3.5],
}
export const COMBINED_CAMERA: [number, number, number, number, number, number] = [3, 29, 15, 1, 0, -0.8]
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

/** One labelled wire: a rounded cable with signal dots, or a plain thin lead for power. */
type Wire = { id: string; parts?: string[]; label?: string; color: string; pts: V3[]; plain?: boolean; reverse?: boolean }
function Wires({ wires }: { wires: Wire[] }) {
  const hs = useHw()
  return <>{wires.map((w, i) => {
    const active = hs.labels || !!w.parts?.some((id) => id === hs.hover || id === hs.sel)
    const mid = new THREE.CatmullRomCurve3(w.pts.map((p) => new THREE.Vector3(...p))).getPoint(0.5)
    return <group key={w.id}>
      {w.plain
        ? <mesh><tubeGeometry args={[new THREE.CatmullRomCurve3(w.pts.map((p) => new THREE.Vector3(...p))), 40, 0.02, 6, false]} /><meshStandardMaterial color={w.color} roughness={0.55} /></mesh>
        : <Current points={w.pts} color={w.color} reverse={w.reverse} phase={(i * 0.137) % 1} />}
      {w.label && active && <Html position={mid.toArray() as V3} center zIndexRange={[10, 0]}><div className="wtag" style={{ borderColor: w.color }}>{w.label}</div></Html>}
    </group>
  })}</>
}

const SIG = '#d9b73a', ANA = '#3fa7a2', I2C = '#8f7fd6', V12 = '#d9534a', V5 = '#e08a3c', GND = '#2a2f33', PROBE = '#3a4448'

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
  const jarHasWater = () => !!live.msg?.quality
  const outFlowing = () => qOpen() && lineFlowing() && jarHasWater()
  const waterColor = () => sampleLook(live.msg?.quality as QualityState | undefined).water
  const foamColor = () => sampleLook(live.msg?.quality as QualityState | undefined).foam
  const verdict = !q ? '…' : q.valve === 'CLOSED' ? 'REJECTED · V-Q CLOSED' : 'GOOD · V-Q OPEN'

  // water path
  const spout: V3 = [JAR[0], 2.75, JAR[2] - 0.85]
  const inletPipe: V3[] = [[0.5, PIPE_Y, PIPE_Z], [2.3, PIPE_Y, PIPE_Z], [2.3, 3.5, PIPE_Z], [JAR[0], 3.5, PIPE_Z], [JAR[0], 3.5, spout[2]], spout]
  const drainPipe: V3[] = [[JAR[0] + 0.95, PIPE_Y, PIPE_Z], [8.8, PIPE_Y, PIPE_Z]]
  const outPipe: V3[] = [[12.2, PIPE_Y, PIPE_Z], [17, PIPE_Y, PIPE_Z]]

  // wires: every one runs between real pins, labelled with the GPIO or net it carries
  const E = { back: 0.55, front: 2.45, y: 0.36 }
  const wires = useMemo<Wire[]>(() => {
    const w: Wire[] = [
      // sensor signals into the ESP32 (back edge facing the water line)
      { id: 'flow', parts: 'esp32,flow'.split(','), label: 'GPIO27 · flow pulses', color: SIG, pts: [[-11.2, 1.9, -3.4], [-9, 3.4, -1.2], [-4, 2.2, 0.2], [-1.5, E.y, E.back]] },
      { id: 'pressure', parts: 'esp32,pressure'.split(','), label: 'GPIO32 · pressure (analogue)', color: ANA, pts: [[-8.5, 2.7, -3.3], [-6, 3.8, -0.6], [-2.6, 2.4, 0.3], [-1.15, E.y, E.back]] },
      { id: 'tds', parts: 'esp32,tds'.split(','), label: 'GPIO34 · TDS (analogue)', color: ANA, pts: [[3.9, 0.4, 1], [2.6, 1.6, 0.8], [0.9, 1.2, 0.7], [0.6, E.y, E.back]] },
      { id: 'turb', parts: 'esp32,turbidity'.split(','), label: 'GPIO35 · turbidity (10k/20k divider)', color: ANA, pts: [[7.75, 0.4, 1], [6.5, 2.4, 1.6], [1.9, 1.9, 1.2], [0.95, E.y, E.back]] },
      { id: 'ds18', parts: 'esp32,temperature'.split(','), label: 'GPIO4 · DS18B20 (4.7k pull-up)', color: SIG, pts: [[JAR[0] + 0.45, 2.7, JAR[2] - 0.2], [4.2, 4.4, -0.8], [2.3, 2.9, 0.1], [1.35, E.y, E.back]] },
      // the probes in the glass reach their interface boards
      { id: 'tdsProbe', parts: 'tds,temperature'.split(','), label: 'TDS probe cable', color: PROBE, pts: [[JAR[0] - 0.45, 2.95, JAR[2] + 0.15], [4.1, 2.6, -0.6], [4.4, 0.5, 0.55]] },
      { id: 'turbProbe', parts: 'turbidity,temperature'.split(','), label: 'turbidity probe cable', color: PROBE, pts: [[JAR[0] + 0.2, 1.45, JAR[2] + 0.6], [5.6, 2.3, -0.6], [8, 1.2, 0.2], [8.2, 0.35, 0.55]] },
      // I2C to the screen and the two relay inputs (front edge)
      { id: 'sda', parts: 'esp32,oled'.split(','), label: 'GPIO21 · SDA', color: I2C, pts: [[-0.3, E.y, E.front], [-0.5, 1, 3.2], [-0.4, 0.4, 4.1]] },
      { id: 'scl', parts: 'esp32,oled'.split(','), label: 'GPIO22 · SCL', color: I2C, pts: [[0.1, E.y, E.front], [0.3, 1.1, 3.2], [0.1, 0.4, 4.1]] },
      { id: 'r1', parts: 'esp32,relay'.split(','), label: 'GPIO26 → line relay IN', color: SIG, pts: [[-1.2, E.y, E.front], [-3, 1.3, 3.2], [-6, 0.6, 3.5]] },
      { id: 'r2', parts: 'esp32,qrelay'.split(','), label: 'GPIO25 → V-Q relay IN', color: SIG, pts: [[1.2, E.y, E.front], [7, 1.6, 3.0], [12.9, 0.6, 3.5]] },
      // 12 V loop: supply → relay contact → valve coil → ground
      { id: 'psu1', parts: 'relay'.split(','), label: '+12 V → line relay COM', color: V12, pts: [[0.1, 1.1, -5.1], [-4, 3.6, 1.2], [-4.2, 0.6, 3.2]] },
      { id: 'psu2', parts: 'qrelay'.split(','), label: '+12 V → V-Q relay COM', color: V12, pts: [[0.5, 1.1, -5.1], [9, 4.2, 1.6], [13.2, 0.6, 3.2]] },
      { id: 'v1', parts: 'relay,valve'.split(','), label: 'relay NO → line valve +', color: V12, pts: [[-4.6, 0.6, 3.6], [-6.2, 1.4, 1.2], [-4.9, 1.4, -2.2]] },
      { id: 'v2', parts: 'qrelay,qvalve'.split(','), label: 'relay NO → V-Q valve +', color: V12, pts: [[14.2, 0.6, 3.6], [12.4, 1.8, 0.4], [11.1, 1.4, -2.2]] },
      { id: 'g1', parts: 'valve'.split(','), label: 'valve − → GND', color: GND, pts: [[-4.1, 1.4, -3], [-3.6, 0.8, -4.8], [-3.6, 0.25, -6.6]] },
      { id: 'g2', parts: 'qvalve'.split(','), label: 'V-Q valve − → GND', color: GND, pts: [[10.4, 1.4, -3], [10.6, 0.8, -4.8], [10.6, 0.25, -6.6]] },
      { id: 'g3', parts: 'relay,qrelay'.split(','), label: 'PSU − → GND', color: GND, pts: [[1.5, 1.1, -5.1], [1.9, 0.6, -6], [1.9, 0.25, -6.6]] },
      { id: 'g4', parts: 'esp32'.split(','), label: 'ESP32 GND → common GND', color: GND, pts: [[-0.9, E.y, E.back], [-1.4, 0.8, -3.5], [-1.4, 0.25, -6.6]] },
      // 5 V and ground to each module
      { id: 'p-relay1', color: V5, plain: true, pts: [[-1.85, E.y, 1.6], [-4, 0.7, 2.2], [-5.8, 0.5, 3.3]] },
      { id: 'p-relay2', color: V5, plain: true, pts: [[1.85, E.y, 1.9], [8, 0.9, 4.4], [14.8, 0.5, 3.4]] },
      { id: 'p-oled', color: V5, plain: true, pts: [[-0.6, E.y, E.front], [-1.1, 0.5, 3.6], [-1, 0.3, 4.1]] },
      { id: 'p-tds', color: V5, plain: true, pts: [[1.85, E.y, 1.2], [3, 0.6, 1.4], [4, 0.3, 1.5]] },
      { id: 'p-turb', color: V5, plain: true, pts: [[1.85, E.y, 1.0], [5, 0.9, 2.4], [8, 0.3, 1.7]] },
      { id: 'p-flow', color: V5, plain: true, pts: [[-1.85, E.y, 1.0], [-7, 2.6, -1.2], [-11.7, 2.0, -3.3]] },
      { id: 'p-pressure', color: V5, plain: true, pts: [[-1.85, E.y, 0.8], [-5.5, 3.2, -0.8], [-8.9, 2.6, -3.3]] },
      { id: 'gnd-relay1', color: GND, plain: true, pts: [[-1.85, E.y, 2.1], [-4, 0.5, 2.8], [-5.6, 0.4, 3.3]] },
      { id: 'gnd-relay2', color: GND, plain: true, pts: [[1.85, E.y, 2.2], [8, 0.7, 4.6], [14.6, 0.4, 3.4]] },
      { id: 'gnd-oled', color: GND, plain: true, pts: [[-0.4, E.y, E.front], [-0.8, 0.4, 3.6], [-0.7, 0.3, 4.1]] },
    ]
    if (node.level) {
      w.push(
        { id: 'trig', parts: 'esp32,level'.split(','), label: 'GPIO5 · TRIG', color: SIG, pts: [[-7.7, 3.2, 4.3], [-4.5, 3.4, 3.4], [-1.9, E.y, 2.1]] },
        { id: 'echo', parts: 'esp32,level'.split(','), label: 'GPIO18 · ECHO (5 V → divider)', color: SIG, pts: [[-7.3, 3.2, 4.5], [-4.2, 2.8, 3.6], [-1.9, E.y, 2.35]] },
      )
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
        <Box at={[0, 0.1, -6.8]} size={[33, 0.14, 0.26]} color="#2a2f33" />
      </group>
      <Html position={[14.5, 0.6, -6.8]} center><div className="wtag" style={{ borderColor: GND }}>COMMON GND RAIL</div></Html>

      <Part id="esp32"><Esp32 at={[0, 0, 1.5]} /></Part>
      <Part id="oled"><Oled node={node} at={[0, 0, 5]} lines={() => [
        `${node.flow} ${val(node.flow).toFixed(1)} L/min`, `${val(node.pressure).toFixed(2)} bar`,
        `TDS ${live.msg?.quality?.reading.tds_ppm ?? '-'} NTU ${live.msg?.quality?.reading.turbidity_ntu ?? '-'}`, `V-Q ${live.msg?.quality?.valve ?? '-'}`]} /></Part>

      {/* 1. source water arrives: the pipe side, with its flow sensor, pressure sensor and line valve */}
      <group position={[-7.5, 0, 0]}>
        <MiniPipe node={node} />
        <Part id="flow"><FlowSensor node={node} /></Part>
        <Part id="pressure"><PressureSensor node={node} /></Part>
        <Part id="valve"><Valve node={node} /></Part>
      </group>
      <Part id="relay"><Relay node={node} at={[-5, 0, 3.5]} /></Part>
      {node.level && <group position={[-14.5, 0, 3.8]}><Part id="level"><LevelSensor node={node} /></Part></group>}

      {/* 2. the pipe climbs over the glass and pours the water in */}
      <WaterPipe points={inletPipe} flowing={lineFlowing} filled={() => !lineClosed() && live.msg?.pump !== 'OFF'} color={waterColor} />
      <Pour at={spout} surfaceY={1.72} on={lineFlowing} color={waterColor} foam={foamColor} />

      {/* 3. the sampling glass with the TDS, turbidity and temperature probes */}
      {q && <Part id="temperature"><group position={JAR}><WaterTank q={q} running /></group></Part>}
      <Part id="tds"><Module at={AT.tds.map((v, i) => (i === 1 ? 0 : v)) as V3} title="TDS METER V1.0" /></Part>
      <Part id="turbidity"><Module at={AT.turbidity.map((v, i) => (i === 1 ? 0 : v)) as V3} title="TURBIDITY INTERFACE" turbidity /></Part>

      {/* 4. the verdict: only good water gets past the V-Q valve and on to the campus tanks */}
      <WaterPipe points={drainPipe} flowing={outFlowing} filled={jarHasWater} color={waterColor} />
      <Part id="qvalve"><group position={[10.5, 0.25, PIPE_Z]}><Solenoid closed={q?.valve === 'CLOSED'} running /></group></Part>
      <WaterPipe points={outPipe} flowing={outFlowing} filled={outFlowing} color={waterColor} />
      <Part id="qrelay"><Relay node={node} at={[14, 0, 3.5]} closedNow={() => live.msg?.quality?.valve === 'CLOSED'} /></Part>

      {/* 12 V supply for both valves */}
      <group position={[0.8, 0, -5.6]}>
        <Box at={[0, 0.55, 0]} size={[2.4, 1.1, 1.2]} color="#3b4650" />
        <Box at={[0, 1.12, 0]} size={[2.2, 0.06, 1]} color="#59656f" />
      </group>
      <Html position={[0.8, 1.8, -5.6]} center><div className="wtag" style={{ borderColor: V12 }}>12 V DC SUPPLY</div></Html>

      {/* labels along the water path */}
      <Html position={[-15.2, 1.7, PIPE_Z]} center><div className="wtag" style={{ borderColor: '#38BDD1' }}>① SOURCE WATER IN →</div></Html>
      <Html position={[JAR[0], 3.3, JAR[2] + 1.8]} center><div className="wtag" style={{ borderColor: '#38BDD1' }}>② SAMPLING GLASS · {look.name}</div></Html>
      <Html position={[10.5, 2.7, PIPE_Z]} center><div className="wtag" style={{ borderColor: q?.valve === 'CLOSED' ? V12 : '#3FD3BE' }}>③ {verdict}</div></Html>
      <Html position={[15.5, 1.4, PIPE_Z]} center><div className="wtag" style={{ borderColor: '#38BDD1' }}>④ TO CAMPUS TANKS →</div></Html>

      <Wires wires={wires} />
    </group>
  )
}
