// A pipe network laid along real streets: the street geometry comes from the map, pipe sizes follow the street class, demand is
// assumed, and the heads and flows come from a steady-state solve of the junction balance equations (Hardy-Cross style linear
// model, the same idea EPANET solves). Velocity = flow / pipe cross-section. Sizes and demand are assumptions, so the velocities
// are illustrative, not measured.
export type StreetLine = { coords: [number, number][]; cls: string }
export type SNode = { id: number; lng: number; lat: number; x: number; y: number; demand: number; head: number; source: boolean }
export type SPipe = { id: string; a: number; b: number; d: number; len: number; flow: number; v: number; cls: string }

const DIAMETER: Record<string, number> = { trunk: 0.5, primary: 0.45, secondary: 0.35, tertiary: 0.25, street: 0.15, street_limited: 0.12 }

export function buildStreetNetwork(lines: StreetLine[]) {
  const ids = new Map<string, number>()
  const nodes: SNode[] = []
  const lng0 = lines[0]?.coords[0][0] ?? 0, lat0 = lines[0]?.coords[0][1] ?? 0
  const kx = 111320 * Math.cos((lat0 * Math.PI) / 180), ky = 110540
  const node = (c: [number, number]) => {
    const key = `${c[0].toFixed(5)},${c[1].toFixed(5)}`
    let id = ids.get(key)
    if (id == null) { id = nodes.length; ids.set(key, id); nodes.push({ id, lng: c[0], lat: c[1], x: (c[0] - lng0) * kx, y: (lat0 - c[1]) * ky, demand: 0, head: 60, source: false }) }
    return id
  }
  const seen = new Map<string, SPipe>()
  const pipes: SPipe[] = []
  for (const l of lines) {
    const d = DIAMETER[l.cls] ?? 0.15
    for (let i = 1; i < l.coords.length; i++) {
      const a = node(l.coords[i - 1]), b = node(l.coords[i])
      if (a === b) continue
      const key = a < b ? `${a},${b}` : `${b},${a}`
      const old = seen.get(key)
      if (old) { if (d > old.d) { old.d = d; old.cls = l.cls } continue }
      const len = Math.hypot(nodes[a].x - nodes[b].x, nodes[a].y - nodes[b].y)
      if (len < 0.5) continue
      const p: SPipe = { id: '', a, b, d, len, flow: 0, v: 0, cls: l.cls }
      seen.set(key, p); pipes.push(p)
    }
  }
  // keep only the largest connected piece, so every pipe can be supplied
  const adj: number[][] = nodes.map(() => [])
  pipes.forEach((p, i) => { adj[p.a].push(i); adj[p.b].push(i) })
  const comp = new Int32Array(nodes.length).fill(-1)
  let best = -1, bestSize = 0
  for (let s = 0, c = 0; s < nodes.length; s++) {
    if (comp[s] >= 0) continue
    let size = 0
    const stack = [s]; comp[s] = c
    while (stack.length) { const n = stack.pop()!; size++; for (const pi of adj[n]) { const m = pipes[pi].a === n ? pipes[pi].b : pipes[pi].a; if (comp[m] < 0) { comp[m] = c; stack.push(m) } } }
    if (size > bestSize) { bestSize = size; best = c }
    c++
  }
  const keepPipes = pipes.filter((p) => comp[p.a] === best)
  const remap = new Map<number, number>()
  const live: SNode[] = []
  const take = (old: number) => { let n = remap.get(old); if (n == null) { n = live.length; remap.set(old, n); live.push({ ...nodes[old], id: n }) } return n }
  const P: SPipe[] = keepPipes.map((p, i) => ({ ...p, id: `P-${i + 1}`, a: take(p.a), b: take(p.b) }))
  const N = live
  if (!N.length) return { nodes: N, pipes: P, sources: [] as number[] }
  // two water sources at opposite corners of the area
  const near = (fx: number, fy: number) => N.reduce((bst, n) => (Math.hypot(n.x - fx, n.y - fy) < Math.hypot(bst.x - fx, bst.y - fy) ? n : bst))
  const xs = N.map((n) => n.x), ys = N.map((n) => n.y)
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys)
  const sources = [near(x0 + (x1 - x0) * 0.18, y0 + (y1 - y0) * 0.2).id, near(x0 + (x1 - x0) * 0.82, y0 + (y1 - y0) * 0.8).id]
  let seed = 4171
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 }
  // demand: along every street, in proportion to its length
  P.forEach((p) => { const q = (p.len / 100) * (0.5 + rnd()); N[p.a].demand += q / 2; N[p.b].demand += q / 2 })
  sources.forEach((s) => { N[s].source = true; N[s].demand = 0; N[s].head = s === sources[0] ? 64 : 60 })
  const cond = P.map((p) => 18 * (p.d / 0.2) ** 4 * 300 / p.len)
  const nb = N.map(() => [] as { id: number; c: number }[])
  P.forEach((p, i) => { nb[p.a].push({ id: p.b, c: cond[i] }); nb[p.b].push({ id: p.a, c: cond[i] }) })
  const diag = nb.map((l) => l.reduce((s, n) => s + n.c, 0))
  const rhs = N.map((n) => (n.source ? 0 : -n.demand + nb[n.id].reduce((s, a) => s + (N[a.id].source ? a.c * N[a.id].head : 0), 0)))
  const mul = (v: Float64Array) => N.map((n) => (n.source ? 0 : diag[n.id] * v[n.id] - nb[n.id].reduce((s, a) => s + (N[a.id].source ? 0 : a.c * v[a.id]), 0)))
  const dot = (a: ArrayLike<number>, b: ArrayLike<number>) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s }
  const x = Float64Array.from(N.map((n) => (n.source ? 0 : 60)))
  const ax = mul(x)
  let res = rhs.map((v, i) => v - ax[i])
  let z = res.map((v, i) => v / diag[i])
  let dir = [...z], rz = dot(res, z)
  for (let k = 0; k < 4000 && dot(res, res) > 1e-12; k++) {
    const ad = mul(Float64Array.from(dir)), alpha = rz / dot(dir, ad)
    for (let i = 0; i < x.length; i++) x[i] += alpha * dir[i]
    res = res.map((v, i) => v - alpha * ad[i])
    z = res.map((v, i) => v / diag[i])
    const next = dot(res, z)
    dir = z.map((v, i) => v + (next / rz) * dir[i]); rz = next
  }
  N.forEach((n) => { if (!n.source) n.head = x[n.id] })
  P.forEach((p, i) => { p.flow = cond[i] * (N[p.a].head - N[p.b].head); p.v = Math.abs(p.flow) / 1000 / (Math.PI * (p.d / 2) ** 2) })
  // the demand is assumed, so scale the whole picture to a plausible range: the busiest tenth of pipes run near 1 m/s
  const sorted = P.map((p) => p.v).sort((a, b) => a - b)
  const p90 = sorted[Math.floor(sorted.length * 0.9)] || 1
  const k = 1.0 / p90
  P.forEach((p) => { p.v *= k; p.flow *= k })
  return { nodes: N, pipes: P, sources }
}
