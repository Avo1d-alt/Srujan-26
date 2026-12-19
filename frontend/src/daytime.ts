// One palette for the time of day, shared by the campus sky and lights and by the day/night dial, so they always agree.
import * as THREE from 'three'

type Key = { h: number; top: string; hor: string; amb: number; sun: number; light: string; night: number }
const KEYS: Key[] = [
  { h: 0, top: '#070d22', hor: '#16224a', amb: 0.42, sun: 0.5, light: '#9db4ff', night: 1 },
  { h: 5, top: '#0d1634', hor: '#2a2f66', amb: 0.42, sun: 0.5, light: '#9db4ff', night: 1 },
  { h: 6, top: '#4a5a9e', hor: '#f2a06b', amb: 0.55, sun: 0.9, light: '#ffb27a', night: 0.45 },
  { h: 7.5, top: '#6fa6e0', hor: '#f6d6a8', amb: 0.75, sun: 1.35, light: '#ffe2b8', night: 0.05 },
  { h: 10, top: '#78b8ef', hor: '#cfe4ef', amb: 0.9, sun: 1.8, light: '#ffffff', night: 0 },
  { h: 15, top: '#78b8ef', hor: '#cfe4ef', amb: 0.9, sun: 1.8, light: '#ffffff', night: 0 },
  { h: 17, top: '#7a9fdc', hor: '#f3cf9a', amb: 0.78, sun: 1.4, light: '#ffd9a0', night: 0.05 },
  { h: 18, top: '#5a5aa6', hor: '#f08a4b', amb: 0.58, sun: 0.95, light: '#ff9b58', night: 0.35 },
  { h: 19.2, top: '#2b2f6c', hor: '#b9577c', amb: 0.46, sun: 0.6, light: '#c9a2ff', night: 0.8 },
  { h: 21, top: '#0e1738', hor: '#1b2756', amb: 0.42, sun: 0.5, light: '#9db4ff', night: 1 },
  { h: 24, top: '#070d22', hor: '#16224a', amb: 0.42, sun: 0.5, light: '#9db4ff', night: 1 },
]
const col = (c: string) => new THREE.Color(c)
const PARSED = KEYS.map((k) => ({ ...k, top: col(k.top), hor: col(k.hor), light: col(k.light) }))

export type Sky = { top: THREE.Color; hor: THREE.Color; light: THREE.Color; amb: number; sun: number; night: number }

/** The sky for an hour of the day (0-24), blended between the two nearest key times. */
export function skyAt(hour: number, out: Sky = { top: new THREE.Color(), hor: new THREE.Color(), light: new THREE.Color(), amb: 0, sun: 0, night: 0 }): Sky {
  const h = ((hour % 24) + 24) % 24
  let i = 0
  while (i < PARSED.length - 2 && h >= PARSED[i + 1].h) i++
  const a = PARSED[i], b = PARSED[i + 1], t = (h - a.h) / (b.h - a.h)
  out.top.lerpColors(a.top, b.top, t); out.hor.lerpColors(a.hor, b.hor, t); out.light.lerpColors(a.light, b.light, t)
  out.amb = a.amb + (b.amb - a.amb) * t; out.sun = a.sun + (b.sun - a.sun) * t; out.night = a.night + (b.night - a.night) * t
  return out
}

/** Which body is up (sun 06-18, moon 18-06) and how far along its arc it is: p = 0 at the left end, 1 at the right end. */
export function body(hour: number) {
  const h = ((hour % 24) + 24) % 24
  const day = h >= 6 && h < 18
  return { day, p: day ? (h - 6) / 12 : ((h + 6) % 24) / 12 }
}

export function phaseName(hour: number) {
  const h = ((hour % 24) + 24) % 24
  return h >= 5 && h < 7.5 ? 'Sunrise' : h >= 7.5 && h < 17 ? 'Day' : h >= 17 && h < 19.5 ? 'Sunset' : 'Night'
}

/** Read by the scene every frame: how dark it is, so street lamps know when to glow. */
export const shared = { night: 0 }
