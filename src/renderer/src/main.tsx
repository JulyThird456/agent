import './assets/main.css'

import { Component, StrictMode, type ErrorInfo, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'

class ErrorBoundary extends Component<{ children: ReactNode }, { error: string | null }> {
  state = { error: null as string | null }

  static getDerivedStateFromError(err: unknown): { error: string } {
    return { error: err instanceof Error ? `${err.message}\n${err.stack ?? ''}` : String(err) }
  }

  componentDidCatch(err: unknown, info: ErrorInfo): void {
    console.error('renderer crashed:', err, info.componentStack)
  }

  render(): ReactNode {
    if (this.state.error) {
      return (
        <div className="crash-screen">
          <div className="crash-box">
            <div className="crash-title">界面出错了</div>
            <pre className="crash-detail">{this.state.error}</pre>
            <div className="crash-actions">
              <button className="btn btn-send" onClick={() => location.reload()}>
                重新加载
              </button>
              <button
                className="btn btn-ghost"
                onClick={() => {
                  this.setState({ error: null })
                }}
              >
                尝试继续
              </button>
            </div>
          </div>
        </div>
      )
    }
    return this.props.children
  }
}

window.addEventListener('error', (e) => console.error('window error:', e.message))
window.addEventListener('unhandledrejection', (e) => console.error('unhandled rejection:', e.reason))

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>
)
