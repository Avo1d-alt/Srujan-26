// The pipe-velocity map on a real Mapbox base map. The pipes follow the real streets of the area: their geometry is read from the map,
// pipe sizes follow the street class, demand is assumed, and the velocities come from a steady-state solve (see streetNetwork.ts).
import mapboxgl from 'mapbox-gl'
import 'mapbox-gl/dist/mapbox-gl.css'
import { useEffect, useRef, useState } from 'react'
import { buildStreetNetwork, type StreetLine } from './streetNetwork'

const env = (import.meta as unknown as { env: Record<string, string | undefined> }).env
export const MAPBOX_KEY = env.VITE_MAPBOX_KEY
const CENTER = (env.VITE_CITY_CENTER?.split(',').map(Number) as [number, number] | undefined) ?? [73.8567, 18.5204]
const CLASSES = new Set(['trunk', 'primary', 'secondary', 'tertiary', 'street'])
/** Velocity colours, blue (slow) to red (fast), like the usual hydraulic-model legend. */
export const VELOCITY_STEPS: [number, string, string][] = [[0, '#3b82c4', 'under 0.3'], [0.3, '#22b8cf', '0.3 – 0.6'], [0.6, '#4caf50', '0.6 – 1.0'], [1, '#e8c547', '1.0 – 1.5'], [1.5, '#f08a3c', '1.5 – 2.0'], [2, '#d93a3a', 'over 2.0']]
const COLOUR = ['step', ['get', 'v'], ...VELOCITY_STEPS.flatMap(([v, c], i) => (i === 0 ? [c] : [v, c]))]
const EMPTY = { type: 'FeatureCollection' as const, features: [] as never[] }

export function CityMap({ onStats }: { onStats: (s: { junctions: number; pipes: number; sources: number } | null) => void }) {
  const box = useRef<HTMLDivElement>(null!)
  const map = useRef<mapboxgl.Map | null>(null)
  const [status, setStatus] = useState('Loading the map…')
  const build = useRef<() => void>(() => {})
  useEffect(() => {
    if (!MAPBOX_KEY || map.current) return
    mapboxgl.accessToken = MAPBOX_KEY
    const m = new mapboxgl.Map({ container: box.current, style: 'mapbox://styles/mapbox/light-v11', center: CENTER, zoom: 14.1, attributionControl: true })
    map.current = m
    m.addControl(new mapboxgl.NavigationControl({ visualizePitch: true }), 'top-right')
    build.current = () => {
      const lines: StreetLine[] = []
      for (const raw of m.querySourceFeatures('composite', { sourceLayer: 'road' })) {
        const f = raw as unknown as { properties: { class?: string; structure?: string } | null; geometry: { type: string; coordinates: unknown } }
        const cls = String(f.properties?.class ?? '')
        const g = f.geometry as { type: 'LineString'; coordinates: number[][] } | { type: 'MultiLineString'; coordinates: number[][][] } | { type: string; coordinates: never }
        if (!CLASSES.has(cls) || f.properties?.structure === 'tunnel') continue
        if (g.type === 'LineString') lines.push({ coords: g.coordinates as unknown as [number, number][], cls })
        else if (g.type === 'MultiLineString') (g.coordinates as number[][][]).forEach((c) => lines.push({ coords: c as [number, number][], cls }))
      }
      if (!lines.length) { setStatus('No streets loaded yet. Zoom in a little and press Update.'); return }
      const net = buildStreetNetwork(lines)
      const pf = net.pipes.map((p) => ({ type: 'Feature' as const, properties: { id: p.id, v: Math.round(p.v * 100) / 100, d: p.d, len: Math.round(p.len), q: Math.round(Math.abs(p.flow) * 10) / 10 },
        geometry: { type: 'LineString' as const, coordinates: [[net.nodes[p.a].lng, net.nodes[p.a].lat], [net.nodes[p.b].lng, net.nodes[p.b].lat]] } }))
      const sf = net.sources.map((id) => ({ type: 'Feature' as const, properties: { name: 'Water source' }, geometry: { type: 'Point' as const, coordinates: [net.nodes[id].lng, net.nodes[id].lat] } }))
      ;(m.getSource('pipes') as mapboxgl.GeoJSONSource | undefined)?.setData({ type: 'FeatureCollection', features: pf })
      ;(m.getSource('sources') as mapboxgl.GeoJSONSource | undefined)?.setData({ type: 'FeatureCollection', features: sf })
      onStats({ junctions: net.nodes.length, pipes: net.pipes.length, sources: net.sources.length })
      setStatus('')
    }
    m.on('load', () => {
      m.addSource('pipes', { type: 'geojson', data: EMPTY })
      m.addSource('sources', { type: 'geojson', data: EMPTY })
      const w = (a: number, b: number, c: number, lo: number, hi: number): mapboxgl.Expression => ['interpolate', ['linear'], ['zoom'], 12, ['case', ['>=', ['get', 'd'], 0.4], a, ['>=', ['get', 'd'], 0.2], b, c], 17, ['case', ['>=', ['get', 'd'], 0.4], hi, ['>=', ['get', 'd'], 0.2], (lo + hi) / 2, lo]]
      m.addLayer({ id: 'pipes-casing', type: 'line', source: 'pipes', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#ffffff', 'line-opacity': 0.7, 'line-width': w(3.2, 2.4, 1.8, 3.4, 8.5) } })
      m.addLayer({ id: 'pipes', type: 'line', source: 'pipes', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': COLOUR as never, 'line-width': w(2, 1.4, 0.9, 1.6, 6) } })
      m.addLayer({ id: 'pipes-hit', type: 'line', source: 'pipes', paint: { 'line-color': '#000', 'line-opacity': 0, 'line-width': 12 } })
      m.addLayer({ id: 'sources', type: 'circle', source: 'sources', paint: { 'circle-radius': 8, 'circle-color': '#ffffff', 'circle-stroke-color': '#1d5f8a', 'circle-stroke-width': 3 } })
      m.addLayer({ id: 'sources-label', type: 'symbol', source: 'sources', layout: { 'text-field': ['get', 'name'], 'text-size': 11, 'text-offset': [0, 1.5], 'text-anchor': 'top' }, paint: { 'text-color': '#1d5f8a', 'text-halo-color': '#fff', 'text-halo-width': 1.5 } })
      m.on('click', 'pipes-hit', (e) => {
        const p = (e.features?.[0] as unknown as { properties?: Record<string, number | string> } | undefined)?.properties
        if (!p) return
        new mapboxgl.Popup({ closeButton: true, offset: 6 }).setLngLat(e.lngLat).setHTML(
          `<b>Pipe ${p.id}</b><br/>Water speed <b>${p.v} m/s</b><br/>Flow ${p.q} L/s<br/>Pipe ${Math.round(Number(p.d) * 1000)} mm wide, ${p.len} m long`).addTo(m)
      })
      m.on('mouseenter', 'pipes-hit', () => { m.getCanvas().style.cursor = 'pointer' })
      m.on('mouseleave', 'pipes-hit', () => { m.getCanvas().style.cursor = '' })
      m.once('idle', () => { build.current() })
    })
    return () => { m.remove(); map.current = null; onStats(null) }
  }, [])        // eslint-disable-line react-hooks/exhaustive-deps
  return <div className="city-mapbox-wrap">
    <div ref={box} className="city-mapbox" role="img" aria-label="Water network on a street map, pipes coloured by water speed" />
    <div className="city-map-tools"><button onClick={() => build.current()} title="Lay the pipes along the streets now on screen">Update for this view</button></div>
    {status && <div className="city-map-status">{status}</div>}
    <div className="city-map-legend"><b>Water speed <small>m/s</small></b>{VELOCITY_STEPS.map(([, c, label]) => <span key={label}><i style={{ background: c }} />{label}</span>)}</div>
  </div>
}
