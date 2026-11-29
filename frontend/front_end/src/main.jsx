import ToastProvider from "./components/shared/ToastProvider.jsx"
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.jsx'
import ThemeProvider from './theme/ThemeProvider.jsx'
import './theme/app-theme.css'

createRoot(document.getElementById('root')).render(
  
    <ThemeProvider><ToastProvider><App /></ToastProvider></ThemeProvider>
  
)
