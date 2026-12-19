// The city pipe-velocity map on a real Mapbox base map. The network is the same independent planning model as the schematic
// (steady-state heads and flows, velocity = flow / pipe area); only its drawing is geographic. One model unit is 12 m.
import mapboxgl from 'mapbox-gl'
import 'mapbox-gl/dist/mapbox-gl.css'
import { useEffect, useMemo, useRef } from 'react'
import { CITY_BOUNDARY, createCityModel } from './cityModel'

const env = (import.meta as unknown as { env: Record<string, string | undefined> }).env
export const MAPBOX_KEY = env.VITE_MAPBOX_KEY
const CENTER = (env.VITE_CITY_CENTER?.split(',').map(Number) as [number, number] | undefined) ?? [73.8567, 18.5204]   // lng,lat of the model's middle
const lngLat = (x: number, y: number): [number, number] => [
  CENTER[0] + ((x - 450) * 12) / (111320 * Math.cos((CENTER[1] * Math.PI) / 180)),
  CENTER[1] - ((y - 275) * 12) / 110540,
]
/** Same colour steps as the schematic's legend. */
const COLOUR = ['step', ['get', 'v'], '#9ca9af', 0.005, '#50b8b4', 0.5, '#67c975', 1.5, '#e2c64c', 2, '#e37b49']

export function CityMap({ model, selected, onSelect }: { model: ReturnType<typeof createCityModel>; selected: string | null; onSelect: (id: string | null) => void }) {
  const box = useRef<HTMLDivElement>(null!)
  const map = useRef<mapboxgl.Map | null>(null)
  const ready = useRef(false)
  const data = useMemo(() => ({
    pipes: { type: 'FeatureCollection' as const, features: model.pipes.map((p) => ({ type: 'Feature' as const, properties: { id: p.id, v: p.velocity, d: p.diameter },
      geometry: { type: 'LineString' as const, coordinates: [lngLat(model.nodes[p.a].x, model.nodes[p.a].y), lngLat(model.nodes[p.b].x, model.nodes[p.b].y)] } })) },
    sources: { type: 'FeatureCollection' as const, features: model.sources.map((id) => ({ type: 'Feature' as const, properties: { name: 'Water source' },
      geometry: { type: 'Point' as const, coordinates: lngLat(model.nodes[id].x, model.nodes[id].y) } })) },
    boundary: { type: 'Feature' as const, properties: {}, geometry: { type: 'Polygon' as const, coordinates: [[...CITY_BOUNDARY, CITY_BOUNDARY[0]].map(([x, y]) => lngLat(x, y))] } },
  }), [model])
  useEffect(() => {
    if (!MAPBOX_KEY || map.current) return
    mapboxgl.accessToken = MAPBOX_KEY
    const m = new mapboxgl.Map({ container: box.current, style: 'mapbox://styles/mapbox/light-v11', center: lngLat(450, 275), zoom: 11.6, attributionControl: true })
    map.current = m
    m.addControl(new mapboxgl.NavigationControl({ visualizePitch: true }), 'top-right')
    m.on('load', () => {
      m.addSource('boundary', { type: 'geojson', data: data.boundary })
      m.addSource('pipes', { type: 'geojson', data: data.pipes })
      m.addSource('sources', { type: 'geojson', data: data.sources })
      m.addLayer({ id: 'boundary-fill', type: 'fill', source: 'boundary', paint: { 'fill-color': '#4c6473', 'fill-opacity': 0.05 } })
      m.addLayer({ id: 'boundary-line', type: 'line', source: 'boundary', paint: { 'line-color': '#435c66', 'line-width': 1.2, 'line-dasharray': [3, 2] } })
      m.addLayer({ id: 'pipes-casing', type: 'line', source: 'pipes', layout: { 'line-cap': 'round' }, paint: { 'line-color': '#ffffff', 'line-opacity': 0.85,
        'line-width': ['interpolate', ['linear'], ['zoom'], 10, ['case', ['>=', ['get', 'd'], 0.4], 3, 1.6], 16, ['case', ['>=', ['get', 'd'], 0.4], 9, 5]] } })
      m.addLayer({ id: 'pipes', type: 'line', source: 'pipes', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': COLOUR as never,
        'line-width': ['interpolate', ['linear'], ['zoom'], 10, ['case', ['>=', ['get', 'd'], 0.4], 1.8, 0.7], 16, ['case', ['>=', ['get', 'd'], 0.4], 6, 3]] } })
      m.addLayer({ id: 'pipe-selected', type: 'line', source: 'pipes', filter: ['==', ['get', 'id'], ''], layout: { 'line-cap': 'round' }, paint: { 'line-color': '#344867', 'line-width': 7, 'line-opacity': 0.9 } })
      m.addLayer({ id: 'pipes-hit', type: 'line', source: 'pipes', paint: { 'line-color': '#000', 'line-opacity': 0, 'line-width': 12 } })
      m.addLayer({ id: 'sources', type: 'circle', source: 'sources', paint: { 'circle-radius': 9, 'circle-color': '#91cddd', 'circle-stroke-color': '#263e4c', 'circle-stroke-width': 2 } })
      m.addLayer({ id: 'sources-label', type: 'symbol', source: 'sources', layout: { 'text-field': ['get', 'name'], 'text-size': 11, 'text-offset': [0, 1.6], 'text-anchor': 'top' }, paint: { 'text-color': '#263e4c', 'text-halo-color': '#fff', 'text-halo-width': 1.5 } })
      m.on('click', 'pipes-hit', (e) => { const id = (e.features?.[0] as unknown as { properties?: { id?: string } } | undefined)?.properties?.id; if (id) onSelect(String(id)) })
      m.on('mouseenter', 'pipes-hit', () => { m.getCanvas().style.cursor = 'pointer' })
      m.on('mouseleave', 'pipes-hit', () => { m.getCanvas().style.cursor = '' })
      ready.current = true
      const b = new mapboxgl.LngLatBounds()
      data.boundary.geometry.coordinates[0].forEach((c) => b.extend(c as [number, number]))
      m.fitBounds(b, { padding: 36, duration: 0 })
      m.setFilter('pipe-selected', ['==', ['get', 'id'], selected ?? ''])
    })
    return () => { m.remove(); map.current = null; ready.current = false }
  }, [data])        // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (ready.current) map.current?.setFilter('pipe-selected', ['==', ['get', 'id'], selected ?? '']) }, [selected])
  return <div ref={box} className="city-mapbox" role="img" aria-label="City water network on a map, pipes coloured by water velocity" />
}
