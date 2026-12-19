import React from 'react'
import ReactDOM from 'react-dom/client'
import '@mantine/core/styles.css'
import '@mantine/dates/styles.css'
import '@mantine/notifications/styles.css'
import '@mantine/spotlight/styles.css'
import '@fontsource/cairo/400.css'
import '@fontsource/cairo/600.css'
import '@fontsource/cairo/700.css'
import './styles.css'
import 'dayjs/locale/ar'
import './i18n'
import App from './App'
import { CrashGuard, watchStrayErrors } from './exceptions'

watchStrayErrors()

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    {/* Last safety net (login, setup...): pages have their own guard inside the menu. */}
    <CrashGuard plain>
      <App />
    </CrashGuard>
  </React.StrictMode>
)
