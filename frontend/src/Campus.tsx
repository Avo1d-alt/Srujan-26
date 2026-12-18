// View 1: the campus world (PRD §8.7.5, W1–W9). Everything that moves reads live.msg every frame.
// The WORLD shows the truth (water spraying from an injected fault right away); COLOURS show what the
// system has DETECTED (a pipe turns red only when an alert is open for it).
import { Html, RoundedBox, useGLTF } from '@react-three/drei'
import { useFrame } from '@react-three/fiber'
import { Suspense, useEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import { COLORS, alertMap, along, layout, pathLength, type Node, type Pipe, type V3 } from './layout'
import { live, type Building, type Network } from './live'

const val = (id?: string) => (id ? live.msg?.readings[id] ?? 0 : 0) || 0
const alerts = () => alertMap(live.msg?.open_alerts ?? [])

function curve(path: V3[]) {
  const c = new THREE.CurvePath<THREE.Vector3>()
  for (let i = 1; i < path.length; i++) c.add(new THREE.LineCurve3(new THREE.Vector3(...path[i - 1]), new THREE.Vector3(...path[i])))
  return c
}

/** A pipe: tube coloured by detection status + water dots moving at a speed that follows the meter. */
function PipeRun({ pipe }: { pipe: Pipe }) {
  const tube = useMemo(() => new THREE.TubeGeometry(curve(pipe.path), 64, pipe.id === 'T1' ? 0.42 : pipe.id.startsWith('Z') ? 0.34 : 0.24, 10), [pipe])
  const mat = useRef<THREE.MeshStandardMaterial>(null!)
  const dots = useRef<THREE.InstancedMesh>(null!)
  const len = pathLength(pipe.path)
  const n = Math.max(6, Math.round(len / 2.2))
  const phase = useRef(0)
  const m4 = useMemo(() => new THREE.Matrix4(), [])
  useFrame(({ clock }, dt) => {
    const st = alerts()[pipe.id]
    const pulse = 0.5 + 0.5 * Math.sin(clock.elapsedTime * 6)
    mat.current.color.set(st === 'alert' ? COLORS.alert : st === 'warn' ? COLORS.warn : COLORS.pipe)
    mat.current.emissive.set(st === 'alert' ? COLORS.alert : '#000')
    mat.current.emissiveIntensity = st === 'alert' ? 0.6 * pulse : 0
    const flow = val(pipe.flow)
    phase.current = (phase.current + (flow > 0.5 ? (1.5 + flow / 30) * dt / len : 0)) % 1
    for (let i = 0; i < n; i++) {
      const p = along(pipe.path, (i / n + phase.current) % 1)
      m4.makeTranslation(p[0], p[1] + 0.05, p[2])
      if (flow <= 0.5) m4.scale(new THREE.Vector3(0.001, 0.001, 0.001))
      dots.current.setMatrixAt(i, m4)
    }
    dots.current.instanceMatrix.needsUpdate = true
  })
  return (
    <group>
      <mesh geometry={tube} castShadow receiveShadow>
        <meshStandardMaterial ref={mat} color={COLORS.pipe} roughness={0.45} metalness={0.3} />
      </mesh>
      <instancedMesh ref={dots} args={[undefined, undefined, n]}>
        <sphereGeometry args={[pipe.id === 'T1' ? 0.4 : pipe.id.startsWith('Z') ? 0.32 : 0.26, 10, 10]} />
        <meshStandardMaterial color={COLORS.water} emissive={COLORS.water} emissiveIntensity={1.4} toneMapped={false} />
      </instancedMesh>
    </group>
  )
}

/** Water spraying out of a leak / burst (from the injected fault = what is really happening). */
function Spray({ at, strength }: { at: V3; strength: number }) {
  const ref = useRef<THREE.InstancedMesh>(null!)
  const N = 60
  const seeds = useMemo(() => Array.from({ length: N }, () => [Math.random(), Math.random() * Math.PI * 2, 0.6 + Math.random()]), [])
  const m4 = useMemo(() => new THREE.Matrix4(), [])
  useFrame(({ clock }) => {
    const h = 1 + Math.min(6, strength / 60)
    seeds.forEach(([o, a, v], i) => {
      const t = (clock.elapsedTime * v * 0.9 + o) % 1
      const r = t * (0.6 + h * 0.25)
      m4.makeTranslation(at[0] + Math.cos(a) * r, at[1] + h * 4 * t * (1 - t) * v, at[2] + Math.sin(a) * r)
      ref.current.setMatrixAt(i, m4)
    })
    ref.current.instanceMatrix.needsUpdate = true
  })
  return (
    <instancedMesh ref={ref} args={[undefined, undefined, N]}>
      <sphereGeometry args={[0.13, 6, 6]} />
      <meshStandardMaterial color="#7cc4ff" transparent opacity={0.85} emissive="#3D9BFF" emissiveIntensity={0.6} />
    </instancedMesh>
  )
}

function Faults({ pipes, buildings }: { pipes: Pipe[]; buildings: Building[] }) {
  const [list, setList] = useState<{ key: string; at: V3; strength: number }[]>([])
  const last = useRef('')
  const shown = useRef<Record<string, { at: V3; strength: number; until: number }>>({})
  useFrame(() => {
    const f = live.msg?.faults ?? []
    const valves = live.msg?.valves ?? {}
    const out: { key: string; at: V3; strength: number }[] = []
    for (const x of f) {
      if ((x.type === 'leak' || x.type === 'burst') && x.target) {
        const p = pipes.find((q) => q.id === x.target)
        const flowing = (p?.valve ? valves[p.valve] !== 'CLOSED' : true) && (x.target !== 'T1' || live.msg?.pump === 'ON')
        if (p && flowing && val(p.flow) > 0.5) out.push({ key: `${x.id}`, at: along(p.path, 0.55), strength: x.magnitude ?? 20 })
      }
      if (x.type === 'overflow' && x.target) {
        const b = buildings.find((q) => q.id === x.target)
        if (b && val('L' + b.id) >= 98 && val('B' + b.id) > 0.5) out.push({ key: `${x.id}`, at: [b.pos[0] + 2.2, roofY(b) + 2.2, b.pos[1]], strength: 15 })
      }
    }
    const now = performance.now()   // keep each spray ~3 s after it stops, so a burst isolated in one tick is still seen
    for (const o of out) shown.current[o.key] = { at: o.at, strength: o.strength, until: now + 3000 }
    for (const [key, v] of Object.entries(shown.current)) if (v.until < now) delete shown.current[key]
    const k = Object.keys(shown.current).join()
    if (k !== last.current) {
      last.current = k
      setList(Object.entries(shown.current).map(([key, v]) => ({ key, at: v.at, strength: v.strength })))
    }
  })
  return <>{list.map((s) => <Spray key={s.key} at={s.at} strength={s.strength} />)}</>
}

// Kenney City Kit Commercial (CC0, www.kenney.nl): one model per building, picked to suit what it is.
const MODEL: Record<string, string> = { '1': 'building-j', '2': 'building-l', '3': 'building-e', '4': 'building-k', '5': 'building-i', '6': 'building-h' }
const FOOT = 9                                   // building footprint on the campus, metres
const HEIGHT: Record<string, number> = { residential: 11, academic: 8, canteen: 5, workshop: 6.5 }
const roofH: Record<string, number> = {}         // measured from each model once loaded
const roofY = (b: Building) => roofH[b.id] ?? HEIGHT[b.type] ?? 7
Object.values(MODEL).forEach((m) => useGLTF.preload(`/models/kenney/${m}.glb`))

function useBuildingModel(id: string) {
  const { scene } = useGLTF(`/models/kenney/${MODEL[id]}.glb`)
  return useMemo(() => {
    const obj = scene.clone(true)
    obj.traverse((o) => { if ((o as THREE.Mesh).isMesh) { o.castShadow = true; o.receiveShadow = true } })
    const box = new THREE.Box3().setFromObject(obj)
    const size = box.getSize(new THREE.Vector3()), c = box.getCenter(new THREE.Vector3())
    const k = FOOT / Math.max(size.x, size.z)
    obj.scale.setScalar(k)
    obj.position.set(-c.x * k, -box.min.y * k, -c.z * k)
    roofH[id] = size.y * k
    return { obj, h: size.y * k }
  }, [scene, id])
}

function BuildingBlock({ b }: { b: Building }) {
  const { obj, h } = useBuildingModel(b.id)
  const water = useRef<THREE.Mesh>(null!)
  const waterMat = useRef<THREE.MeshStandardMaterial>(null!)
  const pad = useRef<THREE.MeshStandardMaterial>(null!)
  const label = useRef<HTMLDivElement>(null!)
  const [x, z] = b.pos
  useFrame(({ clock }) => {
    const lvl = Math.max(0.02, val('L' + b.id) / 100)
    water.current.scale.y = lvl
    water.current.position.y = h + 0.3 + (2.2 * lvl) / 2
    const a = alerts()
    const st = a[b.id] ?? a['S' + b.id]
    waterMat.current.color.set(lvl >= 0.98 ? COLORS.alert : lvl >= 0.95 ? COLORS.warn : lvl <= 0.1 ? COLORS.warn : COLORS.water)
    // status ring around the building: hidden when normal, amber/red (pulsing) when the brain flags it
    pad.current.opacity = st ? 0.55 + 0.35 * Math.sin(clock.elapsedTime * 5) : 0
    pad.current.color.set(st === 'alert' ? COLORS.alert : COLORS.warn)
    if (label.current) label.current.innerHTML =
      `<b>${b.name}</b><span>${val('C' + b.id).toFixed(1)} L/min · tank ${val('L' + b.id).toFixed(0)}%</span>`
  })
  return (
    <group position={[x, 0, z]}>
      {/* models face +z; turn zone B's round so every front door faces the pipes */}
      <primitive object={obj} rotation={[0, z < 0 ? 0 : Math.PI, 0]} />
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.04, 0]}>
        <ringGeometry args={[FOOT * 0.62, FOOT * 0.75, 48]} />
        <meshStandardMaterial ref={pad} color={COLORS.alert} transparent opacity={0} />
      </mesh>
      {/* rooftop tank: glass shell + water column at the live level */}
      <mesh position={[2, h + 1.4, 0]} castShadow>
        <cylinderGeometry args={[1.5, 1.5, 2.4, 24, 1, true]} />
        <meshStandardMaterial color="#dfe9f2" transparent opacity={0.35} side={THREE.DoubleSide} />
      </mesh>
      <mesh ref={water} position={[2, h + 1.4, 0]}>
        <cylinderGeometry args={[1.38, 1.38, 2.2, 24]} />
        <meshStandardMaterial ref={waterMat} color={COLORS.water} transparent opacity={0.85} />
      </mesh>
      <mesh position={[2, h + 0.15, 0]}><cylinderGeometry args={[1.6, 1.6, 0.3, 24]} /><meshStandardMaterial color="#8b98a5" /></mesh>
      <Html position={[0, h + 4.2, 0]} center distanceFactor={60} zIndexRange={[10, 0]}>
        <div ref={label} className="tag" />
      </Html>
    </group>
  )
}

function Valve({ id, pos }: { id: string; pos: V3 }) {
  const wheel = useRef<THREE.Group>(null!)
  const mat = useRef<THREE.MeshStandardMaterial>(null!)
  const target = useRef(0)
  useFrame((_, dt) => {
    const closed = live.msg?.valves[id] === 'CLOSED'
    target.current = closed ? Math.PI / 2 : 0
    wheel.current.rotation.y += (target.current - wheel.current.rotation.y) * Math.min(1, dt * 4)
    mat.current.color.set(closed ? COLORS.alert : COLORS.ok)
  })
  return (
    <group position={pos}>
      <mesh castShadow><boxGeometry args={[0.9, 0.9, 0.9]} /><meshStandardMaterial color="#b08d57" metalness={0.6} roughness={0.35} /></mesh>
      <mesh position={[0, 0.8, 0]}><cylinderGeometry args={[0.08, 0.08, 0.7]} /><meshStandardMaterial color="#555" /></mesh>
      <group ref={wheel} position={[0, 1.2, 0]}>
        <mesh rotation={[Math.PI / 2, 0, 0]}><torusGeometry args={[0.55, 0.09, 8, 24]} /><meshStandardMaterial ref={mat} color={COLORS.ok} /></mesh>
        <mesh><boxGeometry args={[1.1, 0.08, 0.08]} /><meshStandardMaterial color="#444" /></mesh>
      </group>
      <Html position={[0, 2, 0]} center distanceFactor={60} zIndexRange={[10, 0]}><div className="mini">{id}</div></Html>
    </group>
  )
}

function Pump({ at }: { at: V3 }) {
  const rotor = useRef<THREE.Mesh>(null!)
  useFrame((_, dt) => { if (live.msg?.pump === 'ON') rotor.current.rotation.x += dt * 12 })
  return (
    <group position={at}>
      <RoundedBox args={[6, 3, 5]} radius={0.3} position={[0, 1.5, 0]} castShadow><meshStandardMaterial color="#d9e2ea" /></RoundedBox>
      <mesh position={[3.2, 1.5, 0]} rotation={[0, 0, Math.PI / 2]} castShadow><cylinderGeometry args={[1.1, 1.1, 1.4, 24]} /><meshStandardMaterial color="#2f6fb0" metalness={0.4} /></mesh>
      <mesh ref={rotor} position={[4, 1.5, 0]}>
        <boxGeometry args={[0.15, 1.8, 0.3]} /><meshStandardMaterial color="#F0B53A" />
      </mesh>
      <Html position={[0, 4.4, 0]} center distanceFactor={60} zIndexRange={[10, 0]}><div className="tag"><b>Pump P1</b><span>Municipal supply</span></div></Html>
    </group>
  )
}

/** Sensor box on a pipe: the IoT node. Click to open View 2 (hardware). */
function SensorBox({ node, onOpen }: { node: Node; onOpen: (n: Node) => void }) {
  const [hover, setHover] = useState(false)
  const led = useRef<THREE.MeshStandardMaterial>(null!)
  const seen = useRef(0)
  useFrame((_, dt) => {
    if (live.tick !== seen.current) { seen.current = live.tick; led.current.emissiveIntensity = 3 }
    led.current.emissiveIntensity = Math.max(0.2, led.current.emissiveIntensity - dt * 8)
  })
  return (
    <group position={[node.pos[0], node.pos[1] + 0.9, node.pos[2]]}
      onClick={(e) => { e.stopPropagation(); onOpen(node) }}
      onPointerOver={(e) => { e.stopPropagation(); setHover(true); document.body.style.cursor = 'pointer' }}
      onPointerOut={() => { setHover(false); document.body.style.cursor = '' }}>
      <RoundedBox args={[1.3, 1.1, 0.8]} radius={0.12} castShadow>
        <meshStandardMaterial color={hover ? '#ffffff' : '#c9ced4'} emissive={hover ? '#3D9BFF' : '#000'} emissiveIntensity={hover ? 0.3 : 0} />
      </RoundedBox>
      <mesh position={[0.45, 0.9, 0]}><cylinderGeometry args={[0.04, 0.04, 0.8]} /><meshStandardMaterial color="#333" /></mesh>
      <mesh position={[-0.35, 0.2, 0.41]}><sphereGeometry args={[0.09]} /><meshStandardMaterial ref={led} color="#3D9BFF" emissive="#3D9BFF" toneMapped={false} /></mesh>
      {/* always mounted, shown on hover: mounting/unmounting drei Html on every hover makes React warn */}
      <Html position={[0, 1.8, 0]} center distanceFactor={40} zIndexRange={[10, 0]}>
        <div className={`tag ${hover ? '' : 'hidden'}`}><b>{node.label}</b><span>{val(node.flow).toFixed(1)} L/min · {val(node.pressure).toFixed(2)} bar</span><em>click to open the hardware</em></div>
      </Html>
    </group>
  )
}

/** Trees, a road and lawns so the campus reads as a place, kept clear of pipes and buildings. */
function Scenery() {
  const trees = useMemo(() => {
    const out: V3[] = []
    let seed = 7
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647)
    for (let x = -46; x <= 62; x += 7) for (const z of [-44, -38, 38, 44]) out.push([x + rnd() * 3, 0, z + rnd() * 3])
    for (const z of [-26, -20, 20, 26]) for (const x of [-48, -41]) out.push([x + rnd() * 2, 0, z + rnd() * 2])
    for (const x of [10, 30, 52]) for (const z of [-27, 27]) out.push([x + rnd() * 2, 0, z + rnd() * 2])
    return out.map((p) => ({ p, s: 0.8 + rnd() * 0.6 }))
  }, [])
  const trunk = useRef<THREE.InstancedMesh>(null!)
  const crown = useRef<THREE.InstancedMesh>(null!)
  useEffect(() => {
    const m = new THREE.Matrix4()
    trees.forEach(({ p, s }, i) => {
      trunk.current.setMatrixAt(i, m.compose(new THREE.Vector3(p[0], 1 * s, p[2]), new THREE.Quaternion(), new THREE.Vector3(s, s, s)))
      crown.current.setMatrixAt(i, m.compose(new THREE.Vector3(p[0], 3 * s, p[2]), new THREE.Quaternion(), new THREE.Vector3(s, s, s)))
    })
    trunk.current.instanceMatrix.needsUpdate = true
    crown.current.instanceMatrix.needsUpdate = true
  }, [trees])
  return (
    <group>
      <instancedMesh ref={trunk} args={[undefined, undefined, trees.length]} castShadow>
        <cylinderGeometry args={[0.25, 0.35, 2, 8]} /><meshStandardMaterial color="#8a6a4a" />
      </instancedMesh>
      <instancedMesh ref={crown} args={[undefined, undefined, trees.length]} castShadow>
        <icosahedronGeometry args={[1.8, 0]} /><meshStandardMaterial color="#7fb069" flatShading />
      </instancedMesh>
      {/* main road through the middle, with dashed centre line */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[14, 0.02, 0]} receiveShadow><planeGeometry args={[80, 5]} /><meshStandardMaterial color="#c9bfb0" /></mesh>
      {Array.from({ length: 16 }, (_, i) => (
        <mesh key={i} rotation={[-Math.PI / 2, 0, 0]} position={[-23 + i * 5, 0.03, 0]}><planeGeometry args={[2.2, 0.25]} /><meshStandardMaterial color="#fffaf2" /></mesh>
      ))}
      {/* lawns behind the buildings */}
      {[-1, 1].map((s) => (
        <mesh key={s} rotation={[-Math.PI / 2, 0, 0]} position={[20, 0.015, s * 33]} receiveShadow>
          <planeGeometry args={[70, 10]} /><meshStandardMaterial color="#cfe0b4" />
        </mesh>
      ))}
    </group>
  )
}

export function Campus({ net, onOpenNode }: { net: Network; onOpenNode: (n: Node) => void }) {
  const lay = useMemo(() => layout(net), [net])
  return (
    <group>
      <mesh rotation={[-Math.PI / 2, 0, 0]} receiveShadow position={[0, 0, 0]}>
        <planeGeometry args={[600, 500]} />
        <meshStandardMaterial color={COLORS.ground} roughness={1} />
      </mesh>
      {lay.pipes.map((p) => <PipeRun key={p.id} pipe={p} />)}
      {lay.valves.map((v) => <Valve key={v.id} id={v.id} pos={v.pos} />)}
      {lay.nodes.map((n) => <SensorBox key={n.id} node={n} onOpen={onOpenNode} />)}
      <Suspense fallback={null}>{net.buildings.map((b) => <BuildingBlock key={b.id} b={b} />)}</Suspense>
      <Pump at={lay.pump} />
      <Scenery />
      <Faults pipes={lay.pipes} buildings={net.buildings} />
    </group>
  )
}
