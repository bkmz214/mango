import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App2 from './mango/App2.tsx'
import './mango/tokens.css'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App2 />
  </StrictMode>,
)
