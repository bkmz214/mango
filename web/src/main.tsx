import Updates from './mango/Updates'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App2 from './mango/App2.tsx'
import { ErrorBoundary } from './ErrorBoundary.tsx'
import './mango/tokens.css'
import { hubCall, nd, profileLikes } from './api'
import { playlistLibrary } from './mango/profilePlaylistStage'
import { resumeWebRestore } from './mango/profileRecovery'

const root = createRoot(document.getElementById('root')!)
async function start() {
  if ('__TAURI_INTERNALS__' in window) {
    try {
      await resumeWebRestore(localStorage, hubCall, profileLikes, playlistLibrary(nd))
    } catch {
      root.render(<main style={{ padding: '3rem' }}>
        <h1>Восстановление профиля</h1>
        <p role="alert">Не удалось проверить состояние профиля. Дождитесь запуска Hub и повторите проверку.</p>
        <button className="btn" onClick={() => location.reload()}>Повторить проверку</button>
      </main>)
      return
    }
  }
  root.render(<StrictMode><ErrorBoundary><App2 />{'__TAURI_INTERNALS__' in window && <Updates startup />}</ErrorBoundary></StrictMode>)
}
void start()
