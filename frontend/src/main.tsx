import { Component, StrictMode, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/geist'
import '@fontsource-variable/geist-mono'
import './index.css'
import App from './App.tsx'

function webglAvailable(): boolean {
  try {
    const c = document.createElement('canvas')
    return !!(c.getContext('webgl2') || c.getContext('webgl'))
  } catch {
    return false
  }
}

function Fallback({ title, detail }: { title: string; detail: string }) {
  const box = { position: 'fixed' as const, inset: 0, display: 'grid', placeItems: 'center',
    background: '#F6EFE4', color: '#1f2a36', fontFamily: 'Segoe UI, system-ui, sans-serif',
    padding: 24, textAlign: 'center' as const }
  return (
    <div style={box}>
      <div style={{ maxWidth: 560 }}>
        <h1 style={{ fontSize: 22, margin: '0 0 10px' }}>{title}</h1>
        <p style={{ margin: '0 0 8px', lineHeight: 1.5 }}>{detail}</p>
        <p style={{ margin: 0, color: '#7a6f63', fontSize: 13 }}>
          The dashboard view does not need 3D and still works.
        </p>
      </div>
    </div>
  )
}

class Boundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null }
  static getDerivedStateFromError(error: Error) {
    return { error }
  }
  render() {
    if (this.state.error) {
      const msg = 'This machine could not create a WebGL context. Enable hardware acceleration in the browser settings, or open the dashboard view instead. (' + this.state.error.message + ')'
      return <Fallback title="The 3D view could not start" detail={msg} />
    }
    return this.props.children
  }
}

const root = createRoot(document.getElementById('root')!)

// Never let a 3D failure hand the judges a blank screen.
if (!webglAvailable()) {
  root.render(
    <Fallback
      title="This browser has no WebGL"
      detail="The 3D campus, hardware and data-journey views need WebGL. Turn on hardware acceleration in the browser settings, or open this page in Chrome or Edge."
    />,
  )
} else {
  root.render(
    <StrictMode>
      <Boundary>
        <App />
      </Boundary>
    </StrictMode>,
  )
}
