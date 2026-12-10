import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App2 from './mango/App2.tsx'
import { ErrorBoundary } from './ErrorBoundary.tsx'
import './mango/tokens.css'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <App2 />
    </ErrorBoundary>
  </StrictMode>,
)
