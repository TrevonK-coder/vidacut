import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.jsx'
import { gtbTrackUse } from './lib/studio/gtbAuth.js'

// Editing here counts as using Glad To Build, so the shared sign-in is not ended while someone works.
gtbTrackUse()

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
