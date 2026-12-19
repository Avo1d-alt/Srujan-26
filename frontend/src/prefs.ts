// Display preferences shared by the whole app: theme (dark, or a high-contrast light "projector" theme)
// and language. Stored in localStorage so a refresh before the demo keeps them.
import { useSyncExternalStore } from 'react'

export type Theme = 'dark' | 'light'
export type Lang = 'en' | 'hi' | 'mr'

/** Chart colours. SVG presentation attributes can't read CSS variables, so the charts take these. */
export const PALETTES = {
  dark: {
    text: '#ECEEF1', muted: '#7E8691', grid: 'rgba(255,255,255,.05)', axis: '#6B727C',
    water: '#E5372C', flow: '#DADDE3', waterFill: 'rgba(211,39,29,.16)', tankLine: '#8B95A3', tankFill: 'rgba(139,149,163,.10)',
    band: 'rgba(211,39,29,.14)', ok: '#3DD68C', warn: '#F5B544', bad: '#FF6B5E', dim: '#3A4049',
    pipe: '#3A4049', node: '#16191E', nodeLine: 'rgba(255,255,255,.10)',
    series: ['#D3271D', '#ECEEF1', '#F5B544', '#8B95A3', '#FF9A90', '#5A626E'],
  },
  light: {
    text: '#0B0D10', muted: '#6B7280', grid: '#EDEFF2', axis: '#6B7280',
    water: '#D3271D', flow: '#2A2E35', waterFill: 'rgba(211,39,29,.10)', tankLine: '#6B7280', tankFill: 'rgba(107,114,128,.08)',
    band: 'rgba(211,39,29,.10)', ok: '#0F8A55', warn: '#B26B00', bad: '#C4271B', dim: '#C9CED6',
    pipe: '#C9CED6', node: '#FFFFFF', nodeLine: '#D5D9DF',
    series: ['#D3271D', '#2A2E35', '#C98A00', '#8A93A0', '#EE8C84', '#B4BAC3'],
  },
}
export type Palette = (typeof PALETTES)['dark']

const read = <T extends string>(k: string, ok: readonly T[], d: T): T => {
  try { const v = localStorage.getItem(k) as T | null; return v && ok.includes(v) ? v : d } catch { return d }
}
const state = { theme: read<Theme>('aq.theme', ['dark', 'light'], 'light'), lang: read<Lang>('aq.lang', ['en', 'hi', 'mr'], 'en') }
const subs = new Set<() => void>()
const apply = () => { document.documentElement.dataset.theme = state.theme; document.documentElement.lang = state.lang }
apply()

function set<K extends keyof typeof state>(k: K, v: (typeof state)[K]) {
  state[k] = v
  try { localStorage.setItem('aq.' + k, v) } catch { /* private mode: keep it for this session only */ }
  apply()
  subs.forEach((f) => f())
}
const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f) } }

export function useTheme() {
  const theme = useSyncExternalStore(subscribe, () => state.theme)
  return { theme, pal: PALETTES[theme], setTheme: (t: Theme) => set('theme', t) }
}
export function useLangState() {
  const lang = useSyncExternalStore(subscribe, () => state.lang)
  return { lang, setLang: (l: Lang) => set('lang', l) }
}
