// View 2: inside one sensor box (PRD §8.7.2–8.7.3). Every part is drawn in code (no model files) and moves
// with the live readings of the node the user clicked: turbine = flow, needle = pressure, sound rings = level,
// relay + valve = valve state, LED blink + wire pulses = each packet sent.
import { Html, RoundedBox } from '@react-three/drei'
import { useFrame } from '@react-three/fiber'
import { useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import { COLORS, type Node, type V3 } from './layout'
import { live, useLive } from './live'

const val = (id?: string) => (id ? live.msg?.readings[id] ?? 0 : 0) || 0
const PIPE_Z = -2.6
const PIPE_Y = 0.9

function canvasTex(w: number, h: number, draw: (c: CanvasRenderingContext2D) => void) {
  const cv = document.createElement('canvas')
  cv.width = w; cv.height = h
  draw(cv.getContext('2d')!)
  const t = new THREE.CanvasTexture(cv)
  t.colorSpace = THREE.SRGBColorSpace
  return t
}

function Callout({ at, color, title, text }: { at: V3; color: string; title: string; text: string }) {
  return (
    <Html position={at} distanceFactor={12} zIndexRange={[10, 0]}>
      <div className="callout"><i style={{ background: color }} /><div><b>{title}</b><span>{text}</span></div></div>
    </Html>
  )
}

/** H1 ESP32 DevKit V1: the brain of the box. LED blinks on every packet sent. */
function Esp32() {
  const led = useRef<THREE.MeshStandardMaterial>(null!)
  const seen = useRef(0)
  const silk = useMemo(() => canvasTex(512, 280, (c) => {
    c.fillStyle = '#16191d'; c.fillRect(0, 0, 512, 280)
    c.fillStyle = '#e8e8e8'; c.font = 'bold 30px Consolas'; c.fillText('ESP32 DEVKIT V1', 40, 160)
    c.font = '18px Consolas'; c.fillText('GPIO27  GPIO34  GPIO5  GPIO18  GPIO26', 30, 210); c.fillText('3V3   GND   VIN   EN   BOOT', 30, 240)
  }), [])
  const can = useMemo(() => canvasTex(256, 256, (c) => {
    c.fillStyle = '#c9ced4'; c.fillRect(0, 0, 256, 256); c.fillStyle = '#333'; c.font = 'bold 26px Arial'
    c.fillText('ESP32-WROOM', 30, 120); c.font = '18px Arial'; c.fillText('Wi-Fi · BT · 240 MHz', 40, 160)
  }), [])
  useFrame((_, dt) => {
    if (live.tick !== seen.current) { seen.current = live.tick; led.current.emissiveIntensity = 4 }
    led.current.emissiveIntensity = Math.max(0.1, led.current.emissiveIntensity - dt * 10)
  })
  const pins = Array.from({ length: 15 }, (_, i) => -2.3 + i * 0.33)
  return (
    <group position={[0, 0.12, 0.4]}>
      <mesh castShadow receiveShadow><boxGeometry args={[5.4, 0.12, 2.8]} /><meshStandardMaterial map={silk} roughness={0.6} /></mesh>
      <mesh position={[1.35, 0.22, 0]} castShadow><boxGeometry args={[2.1, 0.3, 1.8]} /><meshStandardMaterial map={can} metalness={0.7} roughness={0.3} /></mesh>
      <mesh position={[2.55, 0.08, 0]}><boxGeometry args={[0.35, 0.03, 1.7]} /><meshStandardMaterial color="#c79a3c" metalness={0.8} /></mesh>
      <mesh position={[-2.75, 0.15, 0]}><boxGeometry args={[0.4, 0.22, 0.75]} /><meshStandardMaterial color="#b9bfc6" metalness={0.9} roughness={0.2} /></mesh>
      {[-1.25, 1.25].map((z) => (
        <group key={z}>
          <mesh position={[0, -0.25, z]}><boxGeometry args={[5, 0.28, 0.25]} /><meshStandardMaterial color="#111" /></mesh>
          {pins.map((x) => <mesh key={x} position={[x, 0.12, z]}><boxGeometry args={[0.07, 0.25, 0.07]} /><meshStandardMaterial color="#d4a73c" metalness={0.9} /></mesh>)}
        </group>
      ))}
      {[-1.9, -1.4].map((x) => <mesh key={x} position={[x, 0.1, -0.75]}><boxGeometry args={[0.3, 0.1, 0.2]} /><meshStandardMaterial color="#222" /></mesh>)}
      <mesh position={[-1.7, 0.1, 0.7]}><boxGeometry args={[0.15, 0.06, 0.1]} /><meshStandardMaterial ref={led} color="#3D9BFF" emissive="#3D9BFF" toneMapped={false} /></mesh>
      <Callout at={[1.4, 0.9, 0.3]} color={COLORS.water} title="ESP32 · THE BRAIN" text="Reads every sensor and sends the data over Wi-Fi every 5 min." />
    </group>
  )
}

/** The little water pipe through the box: flow sensor → pressure tee → solenoid valve. Dots = water. */
function MiniPipe({ node }: { node: Node }) {
  const dots = useRef<THREE.InstancedMesh>(null!)
  const phase = useRef(0)
  const m4 = useMemo(() => new THREE.Matrix4(), [])
  const N = 22
  useFrame((_, dt) => {
    const flow = val(node.flow)
    phase.current = (phase.current + (flow > 0.5 ? (0.15 + flow / 600) * dt : 0)) % 1
    for (let i = 0; i < N; i++) {
      m4.makeTranslation(-8 + 16 * ((i / N + phase.current) % 1), PIPE_Y, PIPE_Z)
      if (flow <= 0.5) m4.scale(new THREE.Vector3(0.001, 0.001, 0.001))
      dots.current.setMatrixAt(i, m4)
    }
    dots.current.instanceMatrix.needsUpdate = true
  })
  return (
    <group>
      <mesh position={[0, PIPE_Y, PIPE_Z]} rotation={[0, 0, Math.PI / 2]}>
        <cylinderGeometry args={[0.3, 0.3, 16, 20, 1, true]} /><meshStandardMaterial color="#cfe2f2" transparent opacity={0.35} side={THREE.DoubleSide} />
      </mesh>
      <instancedMesh ref={dots} args={[undefined, undefined, N]}>
        <sphereGeometry args={[0.16, 10, 10]} />
        <meshStandardMaterial color={COLORS.water} emissive={COLORS.water} emissiveIntensity={1.3} toneMapped={false} />
      </instancedMesh>
    </group>
  )
}

/** H2 YF-S201: a turbine that spins with the water; each turn = pulses on the yellow wire. */
function FlowSensor({ node }: { node: Node }) {
  const turbine = useRef<THREE.Group>(null!)
  useFrame((_, dt) => { turbine.current.rotation.x += dt * Math.min(40, val(node.flow) / 6) })
  return (
    <group position={[-5, PIPE_Y, PIPE_Z]}>
      <mesh rotation={[0, 0, Math.PI / 2]} castShadow><cylinderGeometry args={[0.62, 0.62, 2.2, 28, 1, true]} /><meshStandardMaterial color="#1b1b1b" transparent opacity={0.55} side={THREE.DoubleSide} /></mesh>
      {[-1.4, 1.4].map((x) => <mesh key={x} position={[x, 0, 0]} rotation={[0, 0, Math.PI / 2]}><cylinderGeometry args={[0.38, 0.38, 0.6, 20]} /><meshStandardMaterial color="#222" /></mesh>)}
      <group ref={turbine}>
        {Array.from({ length: 6 }, (_, i) => (
          <mesh key={i} rotation={[(i * Math.PI) / 3, 0, 0]} position={[0, 0, 0]}>
            <boxGeometry args={[0.5, 0.95, 0.06]} /><meshStandardMaterial color="#F0B53A" emissive="#F0B53A" emissiveIntensity={0.25} />
          </mesh>
        ))}
      </group>
      <mesh position={[0, 0.72, 0]}><boxGeometry args={[0.7, 0.3, 0.5]} /><meshStandardMaterial color="#111" /></mesh>
      <Callout at={[-1.6, 1.6, 0]} color={COLORS.signal} title="FLOW SENSOR · YF-S201" text="A wheel spins with the water; each turn sends a pulse. Faster wheel = more flow." />
    </group>
  )
}

/** H4 pressure transducer + a gauge whose needle drops on a burst. */
function PressureSensor({ node }: { node: Node }) {
  const needle = useRef<THREE.Group>(null!)
  const face = useMemo(() => canvasTex(256, 256, (c) => {
    c.fillStyle = '#fff'; c.beginPath(); c.arc(128, 128, 124, 0, Math.PI * 2); c.fill()
    c.strokeStyle = '#1f2a36'; c.lineWidth = 6; c.stroke(); c.font = 'bold 20px Arial'; c.fillStyle = '#1f2a36'
    for (let b = 0; b <= 4; b++) { const a = (-210 + b * 60) * Math.PI / 180; c.fillText(String(b), 120 + Math.cos(a) * 90, 135 + Math.sin(a) * 90) }
    c.font = '16px Arial'; c.fillText('bar', 112, 190)
  }), [])
  useFrame((_, dt) => {
    const p = Math.min(4, val(node.pressure))
    const target = -(-210 + p * 60 + 90) * Math.PI / 180
    needle.current.rotation.z += (target - needle.current.rotation.z) * Math.min(1, dt * 5)
  })
  return (
    <group position={[-1.8, PIPE_Y, PIPE_Z]}>
      <mesh position={[0, 0.5, 0]}><cylinderGeometry args={[0.22, 0.22, 0.5, 6]} /><meshStandardMaterial color="#b08d57" metalness={0.8} roughness={0.3} /></mesh>
      <mesh position={[0, 1.05, 0]} castShadow><cylinderGeometry args={[0.26, 0.26, 0.8, 24]} /><meshStandardMaterial color="#c9ced4" metalness={0.9} roughness={0.25} /></mesh>
      <group position={[0, 2.4, 0.2]}>
        <mesh><circleGeometry args={[0.8, 48]} /><meshStandardMaterial map={face} /></mesh>
        <group ref={needle} position={[0, 0, 0.02]}>
          <mesh position={[0, 0.3, 0]}><boxGeometry args={[0.05, 0.62, 0.02]} /><meshStandardMaterial color={COLORS.alert} /></mesh>
        </group>
      </group>
      <Callout at={[0.9, 2.8, 0]} color={COLORS.analog} title="PRESSURE SENSOR" text="Measures how hard the water pushes. A sudden drop = burst." />
    </group>
  )
}

/** H5 relay + H6 solenoid valve: the ESP32 can close the water itself. */
function ValveAndRelay({ node }: { node: Node }) {
  const plunger = useRef<THREE.Mesh>(null!)
  const relayLed = useRef<THREE.MeshStandardMaterial>(null!)
  const coil = useRef<THREE.MeshStandardMaterial>(null!)
  useFrame((_, dt) => {
    const closed = node.valve ? live.msg?.valves[node.valve] === 'CLOSED' : live.msg?.pump === 'OFF'
    plunger.current.position.y += ((closed ? 0.25 : 0.75) - plunger.current.position.y) * Math.min(1, dt * 8)
    relayLed.current.color.set(closed ? COLORS.alert : COLORS.ok)
    relayLed.current.emissive.set(closed ? COLORS.alert : COLORS.ok)
    coil.current.emissiveIntensity = closed ? 0.5 : 0
  })
  const label = node.valve ?? 'pump P1'
  return (
    <group>
      <group position={[3, PIPE_Y, PIPE_Z]}>
        <RoundedBox args={[1.4, 0.9, 0.9]} radius={0.1} castShadow><meshStandardMaterial color="#b08d57" metalness={0.7} roughness={0.3} /></RoundedBox>
        <mesh position={[0, 0.95, 0]} castShadow><cylinderGeometry args={[0.45, 0.45, 0.9, 24]} /><meshStandardMaterial ref={coil} color="#1d1d1d" emissive={COLORS.alert} /></mesh>
        <mesh ref={plunger} position={[0, 0.75, 0]}><cylinderGeometry args={[0.12, 0.12, 0.6]} /><meshStandardMaterial color="#c9ced4" metalness={0.9} /></mesh>
        <Callout at={[0.9, 1.9, 0]} color={COLORS.power} title={`VALVE · ${label}`} text="An electric tap. The system closes it by itself on a burst." />
      </group>
      <group position={[4.4, 0.1, 1.9]}>
        <mesh castShadow><boxGeometry args={[1.6, 0.1, 1]} /><meshStandardMaterial color="#1f5fa8" /></mesh>
        <mesh position={[-0.2, 0.38, 0]} castShadow><boxGeometry args={[0.8, 0.65, 0.75]} /><meshStandardMaterial color="#2c7be5" /></mesh>
        <mesh position={[0.6, 0.12, 0.3]}><sphereGeometry args={[0.07]} /><meshStandardMaterial ref={relayLed} color={COLORS.ok} emissive={COLORS.ok} emissiveIntensity={2} toneMapped={false} /></mesh>
        <Callout at={[0.6, 0.9, 0.2]} color={COLORS.i2c} title="RELAY" text="The switch the ESP32 uses to power the 12 V valve." />
      </group>
    </group>
  )
}

/** H3 JSN-SR04T over a glass tank: sound rings go down and back; the water height is the live level. */
function LevelSensor({ node }: { node: Node }) {
  const water = useRef<THREE.Mesh>(null!)
  const rings = useRef<THREE.Group>(null!)
  useFrame(({ clock }) => {
    const lvl = Math.max(0.03, val(node.level) / 100)
    water.current.scale.y = lvl
    water.current.position.y = 0.1 + (2.6 * lvl) / 2
    const surface = 0.1 + 2.6 * lvl
    rings.current.children.forEach((r, i) => {
      const t = (clock.elapsedTime * 0.9 + i / 3) % 1
      const down = t < 0.5 ? t * 2 : 2 - t * 2
      r.position.y = 3.3 - (3.3 - surface) * down
      r.scale.setScalar(0.3 + down * 0.9)
      ;((r as THREE.Mesh).material as THREE.MeshBasicMaterial).opacity = 0.7 * (1 - down * 0.6)
    })
  })
  return (
    <group position={[7, 0, 0.6]}>
      <mesh position={[0, 1.4, 0]}><cylinderGeometry args={[1.1, 1.1, 2.8, 32, 1, true]} /><meshStandardMaterial color="#dfe9f2" transparent opacity={0.3} side={THREE.DoubleSide} /></mesh>
      <mesh ref={water} position={[0, 1, 0]}><cylinderGeometry args={[1.02, 1.02, 2.6, 32]} /><meshStandardMaterial color={COLORS.water} transparent opacity={0.8} /></mesh>
      <mesh position={[0, 3.55, 0]} castShadow><cylinderGeometry args={[0.28, 0.28, 0.5, 24]} /><meshStandardMaterial color="#1b1b1b" /></mesh>
      <group ref={rings}>
        {[0, 1, 2].map((i) => (
          <mesh key={i} rotation={[Math.PI / 2, 0, 0]}><torusGeometry args={[0.45, 0.025, 6, 32]} /><meshBasicMaterial color="#8E6CEF" transparent /></mesh>
        ))}
      </group>
      <mesh position={[-1.6, 0.1, 1.2]}><boxGeometry args={[1, 0.1, 0.8]} /><meshStandardMaterial color="#2e8b57" /></mesh>
      <Callout at={[1.2, 3.9, 0]} color={COLORS.i2c} title="LEVEL SENSOR · JSN-SR04T" text="Times a sound echo off the water to measure how full the tank is." />
    </group>
  )
}

/** H8 OLED: shows the readings on site (texture redrawn each tick). */
function Oled({ node }: { node: Node }) {
  const cv = useMemo(() => { const c = document.createElement('canvas'); c.width = 256; c.height = 128; return c }, [])
  const tex = useMemo(() => new THREE.CanvasTexture(cv), [cv])
  const seen = useRef(-1)
  useFrame(() => {
    if (seen.current === live.tick) return
    seen.current = live.tick
    const c = cv.getContext('2d')!
    c.fillStyle = '#02060c'; c.fillRect(0, 0, 256, 128); c.fillStyle = '#7fd3ff'; c.font = 'bold 22px Consolas'
    c.fillText(`${node.flow}  ${val(node.flow).toFixed(1)} L/min`, 10, 34)
    c.fillText(`${val(node.pressure).toFixed(2)} bar`, 10, 68)
    c.fillText(node.level ? `Tank ${val(node.level).toFixed(0)}%` : (live.msg?.pump === 'ON' ? 'Pump ON' : 'Pump OFF'), 10, 102)
    tex.needsUpdate = true
  })
  return (
    <group position={[-4.6, 0.1, 1.9]}>
      <mesh castShadow><boxGeometry args={[1.8, 0.1, 1.2]} /><meshStandardMaterial color="#0d2b52" /></mesh>
      <mesh position={[0, 0.07, -0.05]} rotation={[-Math.PI / 2, 0, 0]}><planeGeometry args={[1.5, 0.75]} /><meshBasicMaterial map={tex} toneMapped={false} /></mesh>
      <Callout at={[-0.2, 0.9, 0.3]} color={COLORS.i2c} title="SCREEN" text="Shows the readings on site." />
    </group>
  )
}

/** H9 jumper wires, with a glowing pulse each time a reading is sent. */
function Wire({ from, to, color, lift = 1.2 }: { from: V3; to: V3; color: string; lift?: number }) {
  const curve = useMemo(() => new THREE.CatmullRomCurve3([
    new THREE.Vector3(...from), new THREE.Vector3(from[0], from[1] + lift, from[2]),
    new THREE.Vector3((from[0] + to[0]) / 2, Math.max(from[1], to[1]) + lift, (from[2] + to[2]) / 2),
    new THREE.Vector3(to[0], to[1] + lift * 0.6, to[2]), new THREE.Vector3(...to)]), [from, to, lift])
  const geo = useMemo(() => new THREE.TubeGeometry(curve, 48, 0.045, 6), [curve])
  const pulse = useRef<THREE.Mesh>(null!)
  const t = useRef(1)
  const seen = useRef(0)
  useFrame((_, dt) => {
    if (live.tick !== seen.current) { seen.current = live.tick; t.current = 0 }
    t.current = Math.min(1, t.current + dt * 1.6)
    pulse.current.visible = t.current < 1
    pulse.current.position.copy(curve.getPoint(1 - t.current))
  })
  return (
    <group>
      <mesh geometry={geo}><meshStandardMaterial color={color} roughness={0.5} /></mesh>
      <mesh ref={pulse}><sphereGeometry args={[0.11, 10, 10]} /><meshStandardMaterial color={color} emissive={color} emissiveIntensity={3} toneMapped={false} /></mesh>
    </group>
  )
}

export function Hardware({ node }: { node: Node }) {
  const pin = (x: number, z = 1.65): V3 => [x, 0.45, z]
  return (
    <group>
      <mesh rotation={[-Math.PI / 2, 0, 0]} receiveShadow position={[0, -0.02, 0]}>
        <planeGeometry args={[60, 40]} /><meshStandardMaterial color="#e9dcc6" roughness={1} />
      </mesh>
      {/* H7 IP65 enclosure: grey tray with the clear lid swung open */}
      <RoundedBox args={[19, 0.2, 9.5]} radius={0.1} position={[0.5, -0.05, -0.2]} receiveShadow><meshStandardMaterial color="#b9c0c8" /></RoundedBox>
      <mesh position={[0.5, 2.2, -5.3]} rotation={[-0.25, 0, 0]}><boxGeometry args={[19, 4.8, 0.08]} /><meshStandardMaterial color="#cfe0ee" transparent opacity={0.18} /></mesh>
      <Html position={[-9, 0.4, 4.6]} distanceFactor={12} zIndexRange={[10, 0]}><div className="callout"><i style={{ background: '#8a939c' }} /><div><b>WEATHER-PROOF BOX</b><span>{node.label}: one per pipe joint.</span></div></div></Html>
      <Esp32 />
      <MiniPipe node={node} />
      <FlowSensor node={node} />
      <PressureSensor node={node} />
      <ValveAndRelay node={node} />
      {node.level && <LevelSensor node={node} />}
      <Oled node={node} />
      <Wire from={pin(-1.5, 2.05)} to={[-5, PIPE_Y + 0.85, PIPE_Z]} color={COLORS.signal} lift={1.6} />
      <Wire from={pin(-0.5, 2.05)} to={[-1.8, PIPE_Y + 1.45, PIPE_Z]} color={COLORS.analog} lift={1.4} />
      <Wire from={pin(1.2, 2.05)} to={[3.8, 0.3, 1.9]} color={COLORS.i2c} lift={0.8} />
      <Wire from={[4.2, 0.3, 1.6]} to={[3, PIPE_Y + 1.4, PIPE_Z]} color={COLORS.power} lift={1.2} />
      <Wire from={pin(-2.2, 2.05)} to={[-4.6, 0.25, 1.6]} color={COLORS.i2c} lift={0.6} />
      {node.level && <Wire from={pin(2.2, 2.05)} to={[5.4, 0.25, 1.8]} color={COLORS.signal} lift={0.8} />}
      {node.level && <Wire from={[5.9, 0.25, 1.8]} to={[7, 3.4, 0.6]} color={COLORS.gnd} lift={1} />}
    </group>
  )
}

const WIRING = [
  ['Flow sensor signal', 'GPIO 27', COLORS.signal, 'pulses ÷ 7.5 = L/min'],
  ['Pressure sensor', 'GPIO 34', COLORS.analog, 'ADC1 (ADC2 stops when Wi-Fi is on)'],
  ['Level TRIG / ECHO', 'GPIO 5 / 18', COLORS.signal, 'ECHO 5 V → divider to 3.3 V'],
  ['Relay IN → valve', 'GPIO 26', COLORS.i2c, 'switches 12 V to the solenoid'],
  ['Screen SDA / SCL', 'GPIO 21 / 22', COLORS.i2c, 'I2C'],
  ['Status LED', 'GPIO 2', COLORS.water, 'blinks on every publish'],
] as const

/** 2D panel next to View 2: the JSON the box sends (H11) and the wiring map (H12). */
function Card({ title, children }: { title: React.ReactNode; children: React.ReactNode }) {
  const [shut, setShut] = useState(false)
  return <div className={`card ${shut ? 'shut' : ''}`}><h4 onClick={() => setShut(!shut)} title="click to show / hide">{title} {shut ? '▸' : '▾'}</h4>{children}</div>
}

export function HardwareOverlay({ node }: { node: Node }) {
  const m = useLive(400)
  const r = m?.readings ?? {}
  const packet = {
    sensor_id: node.flow, type: 'flow', node: node.label, ts: m?.sim_time, value: r[node.flow], unit: 'L/min',
    pressure_bar: r[node.pressure], ...(node.level ? { tank_pct: r[node.level] } : {}),
    valve: node.valve ? m?.valves[node.valve] : m?.pump,
  }
  return (
    <div className="hw">
      <Card title={<>📡 Packet sent every tick · <code>campus/water/{node.flow}</code></>}>
        <pre>{JSON.stringify(packet, null, 2)}</pre>
      </Card>
      <Card title="🔌 Wiring (ESP32 DevKit V1)">
        <table><tbody>
          {WIRING.map(([what, pin, color, note]) => (
            <tr key={what}><td><span className="dot" style={{ background: color }} />{what}</td><td>{pin}</td><td style={{ color: '#7a6f63' }}>{note}</td></tr>
          ))}
        </tbody></table>
      </Card>
    </div>
  )
}
