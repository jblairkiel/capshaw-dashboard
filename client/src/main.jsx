import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.jsx'
import ConnectionBoundary from './components/ConnectionBoundary.jsx'
import { installConnectionWatch } from './lib/connection.js'
import { registerWorker } from './lib/push.js'

// Before the first request, so even the sign-in check is watched for weak signal.
installConnectionWatch()

// The phone notifications worker (public/sw.js). It caches nothing; it is
// registered on every visit so a phone that turned notifications on keeps
// getting them, and a new version is picked up.
if (import.meta.env.PROD) registerWorker()

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <ConnectionBoundary>
      <App />
    </ConnectionBoundary>
  </StrictMode>,
)
