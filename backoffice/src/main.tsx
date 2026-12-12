// The seller's back office: a separate program from the shop's, with its own data.
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/dm-sans'
import '@fontsource-variable/alexandria'
import '../../src/index.css'
import { I18nProvider } from '../../src/lib/i18n'
import { ToastProvider } from '../../src/ui/kit'
import App from './App'

const TITLE = { fr: 'HRI · Back office', ar: 'HRI · المكتب الخلفي', en: 'HRI · Back office' }

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <I18nProvider title={TITLE}>
      <ToastProvider>
        <App />
      </ToastProvider>
    </I18nProvider>
  </StrictMode>,
)
