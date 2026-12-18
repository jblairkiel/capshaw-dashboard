import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.jsx'
import ConnectionBoundary from './components/ConnectionBoundary.jsx'
import { installConnectionWatch } from './lib/connection.js'

// Before the first request, so even the sign-in check is watched for weak signal.
installConnectionWatch()

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <ConnectionBoundary>
      <App />
    </ConnectionBoundary>
  </StrictMode>,
)
