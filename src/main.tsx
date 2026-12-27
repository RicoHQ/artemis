import '@fontsource-variable/atkinson-hyperlegible-next'
import '@fontsource/stix-two-text/400.css'
import '@fontsource/stix-two-text/700.css'
import 'katex/dist/katex.min.css'
import { createRoot } from 'react-dom/client'
import { HashRouter } from 'react-router-dom'
import App from './App'
import { AuthProvider } from './lib/auth'
import './styles.css'
import { TalkProvider } from './ui/bits'

createRoot(document.getElementById('root')!).render(
  <HashRouter><TalkProvider><AuthProvider><App /></AuthProvider></TalkProvider></HashRouter>,
)
