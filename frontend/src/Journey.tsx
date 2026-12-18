// View 3: the data journey (PRD §8.7.4). Each tick a blue packet travels Sensor → Gateway → Brain → NeonDB →
// Dashboard. When the brain raises an alert, its detector slot lights up; an automatic action sends a red
// command packet back to the valve, and a high/critical alert sends one to the phone.
import { Html, RoundedBox } from '@react-three/drei'
import { useFrame } from '@react-three/fiber'
import { useCallback, useMemo, useRef } from 'react'
import * as THREE from 'three'
import { COLORS, type V3 } from './layout'
import { live, useTick, type Msg } from './live'

const AT: Record<string, V3> = { sensor: [-13, 1, 0], gateway: [-6.5, 1, 0], brain: [0, 1.6, 0], db: [6.5, 1, 0],
  dash: [13, 1.6, -2], phone: [13, 1.2, 3], valve: [-13, 0.6, 3.2] }
const DETECTORS: [string, string][] = [['D1', 'leak'], ['D2', 'burst'], ['D3', 'night_flow'], ['D4', 'overflow'],
  ['D5', 'tank_low'], ['D6', 'waste'], ['D7', 'sensor_fault']]
const NAMES: Record<string, string> = { leak: 'water balance', burst: 'burst', night_flow: 'night flow', overflow: 'overflow',
  tank_low: 'low tank', waste: 'waste', sensor_fault: 'sensor health' }

type Packet = { pts: THREE.Vector3[]; t: number; speed: number; red: boolean }
const route = (...k: string[]) => k.map((x) => new THREE.Vector3(...AT[x]))

function Label({ at, title, text }: { at: V3; title: string; text: string }) {
  return (
    <Html position={at} center distanceFactor={22} zIndexRange={[10, 0]}>
      <div className="callout" style={{ width: 170 }}><i style={{ background: COLORS.water }} /><div><b>{title}</b><span>{text}</span></div></div>
    </Html>
  )
}

function Packets({ pool }: { pool: { current: Packet[] } }) {
  const blue = useRef<THREE.InstancedMesh>(null!)
  const red = useRef<THREE.InstancedMesh>(null!)
  const m4 = useMemo(() => new THREE.Matrix4(), [])
  const v = useMemo(() => new THREE.Vector3(), [])
  useFrame((_, dt) => {
    pool.current = pool.current.filter((p) => (p.t += dt * p.speed) < 1)
    let nb = 0, nr = 0
    for (const p of pool.current) {
      const seg = p.pts.length - 1
      const f = p.t * seg, i = Math.min(seg - 1, Math.floor(f)), u = f - i
      v.lerpVectors(p.pts[i], p.pts[i + 1], u)
      v.y += Math.sin(u * Math.PI) * 1.2                      // little hop between stations
      m4.makeTranslation(v.x, v.y, v.z)
      if (p.red) red.current.setMatrixAt(nr++, m4); else blue.current.setMatrixAt(nb++, m4)
    }
    blue.current.count = nb; red.current.count = nr
    blue.current.instanceMatrix.needsUpdate = true; red.current.instanceMatrix.needsUpdate = true
  })
  return (
    <>
      <instancedMesh ref={blue} args={[undefined, undefined, 64]}><sphereGeometry args={[0.28, 14, 14]} />
        <meshStandardMaterial color={COLORS.water} emissive={COLORS.water} emissiveIntensity={2} toneMapped={false} /></instancedMesh>
      <instancedMesh ref={red} args={[undefined, undefined, 16]}><sphereGeometry args={[0.38, 14, 14]} />
        <meshStandardMaterial color={COLORS.alert} emissive={COLORS.alert} emissiveIntensity={2.5} toneMapped={false} /></instancedMesh>
    </>
  )
}

function Brain({ flash }: { flash: { current: Record<string, number> } }) {
  const mats = useRef<THREE.MeshStandardMaterial[]>([])
  useFrame((_, dt) => {
    const open = new Set((live.msg?.open_alerts ?? []).map((a) => a.type))
    DETECTORS.forEach(([, type], i) => {
      const f = (flash.current[type] = Math.max(0, (flash.current[type] ?? 0) - dt * 0.6))
      const m = mats.current[i]
      m.color.set(f > 0 || open.has(type) ? COLORS.alert : '#dfe7ee')
      m.emissive.set(COLORS.alert)
      m.emissiveIntensity = f > 0 ? 1 + 2 * f : open.has(type) ? 0.35 : 0
    })
  })
  return (
    <group position={AT.brain}>
      <RoundedBox args={[5.2, 3.2, 3]} radius={0.3}><meshPhysicalMaterial color="#e8f3ff" transmission={0.6} roughness={0.15} thickness={0.5} transparent opacity={0.55} /></RoundedBox>
      {DETECTORS.map(([d, type], i) => (
        <group key={d} position={[-1.95 + i * 0.65, 0, 0]}>
          <mesh><boxGeometry args={[0.5, 1.8, 1.6]} /><meshStandardMaterial ref={(m) => { if (m) mats.current[i] = m }} color="#dfe7ee" toneMapped={false} /></mesh>
          <Html position={[0, -1.35, 0.8]} center distanceFactor={22} zIndexRange={[10, 0]}><div className="mini" title={NAMES[type]}>{d}</div></Html>
        </group>
      ))}
    </group>
  )
}

function Db({ hits }: { hits: { current: number } }) {
  const discs = useRef<THREE.Group>(null!)
  useFrame((_, dt) => {
    hits.current = Math.max(0, hits.current - dt * 3)
    discs.current.children.forEach((c) => (((c as THREE.Mesh).material as THREE.MeshStandardMaterial).emissiveIntensity = 0.15 + hits.current))
  })
  return (
    <group ref={discs} position={AT.db}>
      {[0, 0.75, 1.5].map((y) => (
        <mesh key={y} position={[0, y - 0.6, 0]} castShadow><cylinderGeometry args={[1.5, 1.5, 0.6, 32]} />
          <meshStandardMaterial color="#2bb3a3" emissive="#2bb3a3" emissiveIntensity={0.15} toneMapped={false} /></mesh>
      ))}
    </group>
  )
}

function Screen({ at, w, h, draw, every = 1 }: { at: V3; w: number; h: number; draw: (c: CanvasRenderingContext2D, m: Msg | null) => void; every?: number }) {
  const cv = useMemo(() => { const c = document.createElement('canvas'); c.width = 512; c.height = Math.round(512 * h / w); return c }, [w, h])
  const tex = useMemo(() => new THREE.CanvasTexture(cv), [cv])
  const seen = useRef(-1)
  useFrame(() => {
    if (live.tick - seen.current < every) return
    seen.current = live.tick
    draw(cv.getContext('2d')!, live.msg)
    tex.needsUpdate = true
  })
  return <mesh position={at}><planeGeometry args={[w, h]} /><meshBasicMaterial map={tex} toneMapped={false} /></mesh>
}

export function Journey() {
  const pool = useRef<Packet[]>([])
  const flash = useRef<Record<string, number>>({})
  const hits = useRef(0)
  const phone = useRef<{ text: string; until: number }>({ text: '', until: 0 })
  const n = useRef(0)
  const onTick = useCallback((m: Msg) => {
    if (n.current++ % 2 === 0)        // one packet every other tick keeps the scene readable at 12x
      pool.current.push({ pts: route('sensor', 'gateway', 'brain', 'db', 'dash'), t: 0, speed: 0.55, red: false })
    hits.current = 1
    for (const a of m.new_alerts) {
      flash.current[a.type] = 1
      if (a.severity === 'critical' || a.severity === 'high') {
        pool.current.push({ pts: route('brain', 'phone'), t: 0, speed: 0.8, red: true })
        phone.current = { text: `${a.type.replace('_', ' ')} · ${a.location_name}`, until: performance.now() + 6000 }
      }
    }
    m.new_actions.forEach(() => pool.current.push({ pts: route('brain', 'gateway', 'sensor', 'valve'), t: 0, speed: 0.5, red: true }))
  }, [])
  useTick(onTick)
  const valveWheel = useRef<THREE.Group>(null!)
  useFrame((_, dt) => {
    const closed = Object.values(live.msg?.valves ?? {}).includes('CLOSED') || live.msg?.pump === 'OFF'
    valveWheel.current.rotation.y += ((closed ? Math.PI / 2 : 0) - valveWheel.current.rotation.y) * Math.min(1, dt * 3)
  })
  return (
    <group>
      <mesh rotation={[-Math.PI / 2, 0, 0]} receiveShadow position={[0, -0.3, 0]}><planeGeometry args={[80, 50]} /><meshStandardMaterial color={COLORS.ground} /></mesh>
      {/* S-M1 sensor node + the valve it controls */}
      <RoundedBox args={[1.8, 1.5, 1.1]} radius={0.15} position={AT.sensor} castShadow><meshStandardMaterial color="#c9ced4" /></RoundedBox>
      <mesh position={[AT.sensor[0] + 0.6, 2.4, 0]}><cylinderGeometry args={[0.05, 0.05, 1.2]} /><meshStandardMaterial color="#333" /></mesh>
      <group position={AT.valve}>
        <mesh><boxGeometry args={[1, 0.8, 0.8]} /><meshStandardMaterial color="#b08d57" metalness={0.6} /></mesh>
        <group ref={valveWheel} position={[0, 0.8, 0]}><mesh rotation={[Math.PI / 2, 0, 0]}><torusGeometry args={[0.5, 0.08, 8, 24]} /><meshStandardMaterial color={COLORS.alert} /></mesh></group>
      </group>
      {/* S-M2 gateway: Raspberry Pi */}
      <group position={AT.gateway}>
        <mesh castShadow><boxGeometry args={[2.6, 0.15, 1.8]} /><meshStandardMaterial color="#2e8b57" /></mesh>
        {[-0.8, -0.2].map((z) => <mesh key={z} position={[1, 0.35, z + 0.5]}><boxGeometry args={[0.55, 0.55, 0.5]} /><meshStandardMaterial color="#c9ced4" metalness={0.8} /></mesh>)}
        <mesh position={[-0.4, 0.2, 0]}><boxGeometry args={[0.9, 0.15, 0.9]} /><meshStandardMaterial color="#222" /></mesh>
      </group>
      <Brain flash={flash} />
      <Db hits={hits} />
      {/* S-M5 dashboard monitor */}
      <group>
        <mesh position={[AT.dash[0], AT.dash[1], AT.dash[2] - 0.08]} castShadow><boxGeometry args={[4.6, 2.9, 0.12]} /><meshStandardMaterial color="#1f2a36" /></mesh>
        <mesh position={[AT.dash[0], 0, AT.dash[2]]}><boxGeometry args={[0.3, 1.8, 0.3]} /><meshStandardMaterial color="#1f2a36" /></mesh>
        <Screen at={[AT.dash[0], AT.dash[1], AT.dash[2]]} w={4.3} h={2.6} draw={(c, m) => {
          c.fillStyle = '#F6EFE4'; c.fillRect(0, 0, 512, 310); c.fillStyle = '#1f2a36'; c.font = 'bold 30px Segoe UI'; c.fillText('AquaTwin', 18, 44)
          const open = m?.open_alerts ?? []
          c.font = '22px Segoe UI'; c.fillStyle = open.length ? '#E5484D' : '#1a9e8f'
          c.fillText(open.length ? `${open.length} open alert(s)` : 'All normal ✓', 18, 86)
          c.fillStyle = '#4a5563'
          open.slice(-4).forEach((a, i) => c.fillText(`• ${a.type.replace('_', ' ')} · ${a.location_name}`.slice(0, 40), 18, 128 + i * 34))
          c.fillText(`₹${(m?.totals.rupees_lost ?? 0).toLocaleString('en-IN')} lost · ${Math.round((m?.totals.litres_saved ?? 0) / 1000)} kL saved`, 18, 290)
        }} />
      </group>
      {/* S-M7 phone */}
      <group position={AT.phone}>
        <RoundedBox args={[1.3, 2.4, 0.15]} radius={0.12} rotation={[-0.35, 0, 0]}><meshStandardMaterial color="#1b1b1b" /></RoundedBox>
        <group rotation={[-0.35, 0, 0]}>
          <Screen at={[0, 0, 0.09]} w={1.15} h={2.2} draw={(c) => {
            const on = performance.now() < phone.current.until
            c.fillStyle = '#0b141a'; c.fillRect(0, 0, 512, 980); c.fillStyle = '#25D366'; c.font = 'bold 42px Segoe UI'; c.fillText('WhatsApp', 40, 80)
            if (on) {
              c.fillStyle = '#fff'; c.fillRect(30, 140, 452, 300); c.fillStyle = '#E5484D'; c.font = 'bold 40px Segoe UI'; c.fillText('🚨 AquaTwin alert', 50, 210)
              c.fillStyle = '#1f2a36'; c.font = '34px Segoe UI'
              phone.current.text.match(/.{1,22}(\s|$)/g)?.slice(0, 4).forEach((l, i) => c.fillText(l.trim(), 50, 270 + i * 44))
            }
          }} />
        </group>
      </group>
      <Packets pool={pool} />
      <Label at={[AT.sensor[0], -0.8, 1.6]} title="1 · SENSOR BOX" text="ESP32 reads flow, pressure and level, sends JSON." />
      <Label at={[AT.gateway[0], -0.8, 1.6]} title="2 · GATEWAY" text="Raspberry Pi collects every box's messages (MQTT)." />
      <Label at={[AT.brain[0], -0.8, 2.2]} title="3 · BRAIN" text="7 detectors: balance, burst, night flow, overflow…" />
      <Label at={[AT.db[0], -0.8, 1.8]} title="4 · NEONDB" text="Stores every reading, alert and action." />
      <Label at={[AT.dash[0], -0.8, 0.4]} title="5 · DASHBOARD + PHONE" text="Alerts on screen and on WhatsApp." />
    </group>
  )
}
