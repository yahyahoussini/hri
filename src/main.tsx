import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/dm-sans'
import '@fontsource-variable/alexandria'
import './index.css'
import App from './App'
import { I18nProvider } from './lib/i18n'
import { registerServiceWorker } from './lib/local/sw'
import { ToastProvider } from './ui/kit'

// Only the built program is kept for offline use; during development every file comes fresh.
if (import.meta.env.PROD) registerServiceWorker()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <I18nProvider>
      <ToastProvider>
        <App />
      </ToastProvider>
    </I18nProvider>
  </StrictMode>,
)
