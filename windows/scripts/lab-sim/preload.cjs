/*
 * Runs in the device window (the frame) and in the app inside it. In the app it does what the iPhone's own shell does:
 * window.api over the iPhone bridge (ios/app/.../WebController.swift), events, and the room for the clock and the home bar.
 */
const { ipcRenderer } = require('electron')

const spec = ipcRenderer.sendSync('lab-spec')

if (window === window.top) {
  // The device frame: give it its size and listen for the app's colours.
  window.__labSpec = spec
  ipcRenderer.on('lab-look-top', (_e, look) => document.body && (document.body.dataset.dark = look.dark ? '1' : ''))
  window.__labClose = () => ipcRenderer.send('lab-close')
  window.__labRotate = () => ipcRenderer.send('lab-rotate')
  window.__labSize = () => ipcRenderer.send('lab-size')
  ipcRenderer.on('lab-scale', (_e, z) => window.__labOnScale?.(z))
  window.__labKey = (k) => ipcRenderer.send('lab-key', k)
  window.__labSwitch = (name) => ipcRenderer.send('lab-switch', name)
  window.__labTheme = () => ipcRenderer.send('lab-key', { theme: true })
  ipcRenderer.on('lab-kb-top', (_e, mode) => window.__labKb && window.__labKb(mode))
} else {
  // The app.
  window.__cmLabPost = (m) => (m.look ? void ipcRenderer.send('lab-look', m.look) : ipcRenderer.invoke('lab-api', m.channel, m.payload))
  ipcRenderer.on('lab-emit', (_e, event, json) => window.__cmEmit && window.__cmEmit(event, JSON.parse(json)))
  try { localStorage.getItem('cm.lang') || localStorage.setItem('cm.lang', spec.lang) } catch {}
  // The app inside the frame must see an iPhone or iPad, as on the device (the bridge picks html.iphone from these).
  // setUserAgent on the window does not reach the frame's navigator, so it is set here too.
  Object.defineProperty(Navigator.prototype, 'userAgent', { get: () => spec.ua, configurable: true })
  Object.defineProperty(Navigator.prototype, 'maxTouchPoints', { get: () => 5, configurable: true })
  Object.defineProperty(Screen.prototype, 'width', { get: () => spec.w, configurable: true })
  Object.defineProperty(Screen.prototype, 'height', { get: () => spec.h, configurable: true })
  window.eval(spec.bridgeText)
  // Straight in: the first time a device opens, it logs in as the example doctor (log out in the app to see the login screen).
  if (spec.login && !sessionStorage.getItem('cm-lab-in')) {
    sessionStorage.setItem('cm-lab-in', '1')
    ipcRenderer.invoke('lab-api', 'auth:login', JSON.stringify(spec.login)).then((r) => JSON.parse(r).ok && location.reload())
  }
  // The keyboard: comes up for a field you can type in (the number pad for number fields), goes when nothing is.
  const typeable = (el) => el && (el.isContentEditable || el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && !/^(checkbox|radio|button|submit|reset|file|range|color|hidden)$/.test(el.type) && !el.readOnly))
  const kindOf = (el) => {
    const m = el.getAttribute('inputmode')
    if (m === 'numeric' || m === 'decimal' || m === 'tel') return m
    if (el.type === 'number') return 'decimal'
    if (el.type === 'tel') return 'tel'
    return 'text'
  }
  addEventListener('focusin', (e) => typeable(e.target) && ipcRenderer.send('lab-kb', kindOf(e.target)))
  addEventListener('focusout', () => setTimeout(() => typeable(document.activeElement) || ipcRenderer.send('lab-kb', null), 60))
  ipcRenderer.on('lab-key', (_e, k) => {
    const el = document.activeElement
    if (k && k.theme) {
      // Dark/light, like switching it in the iPhone's settings: the app's own saved choice, then a fresh start of the page.
      const dark = document.documentElement.getAttribute('data-mantine-color-scheme') === 'dark'
      localStorage.setItem('cm.color-scheme', dark ? 'light' : 'dark')
      return location.reload()
    }
    if (typeof k === 'object') {
      // How much the keyboard covers: the app makes room (login, setup) or the field is scrolled into view, as iOS does.
      const kept = window.__cmKeyboard && window.__cmKeyboard(k.kb)
      if (k.kb && !kept && el) {
        const r = el.getBoundingClientRect()
        if (r.bottom > innerHeight - k.kb - 8) el.scrollIntoView({ block: 'center', behavior: 'smooth' })
      }
      return
    }
    if (!typeable(el)) return
    if (k === 'Hide') return el.blur()
    if (k === 'Backspace') return document.execCommand('delete')
    if (k === 'Enter') {
      if (el.tagName === 'TEXTAREA' || el.isContentEditable) return document.execCommand('insertText', false, '\n')
      const ev = new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, bubbles: true, cancelable: true })
      if (el.dispatchEvent(ev) && el.form) el.form.requestSubmit()
      else if (!el.form) el.blur()
      return
    }
    document.execCommand('insertText', false, k)
  })
  const { top, bottom, left = 0, right = 0 } = spec.insets
  addEventListener('DOMContentLoaded', () => document.head.append(Object.assign(document.createElement('style'), {
    // The room for the clock and the home bar (a real iPhone gives it through env(safe-area-inset-*)), and iOS's floating scrollbars.
    textContent: `html.ios{--sat:${top}px!important;--sab:${bottom}px!important;--sal:${left}px;--sar:${right}px}::-webkit-scrollbar{display:none!important}`
  })))
}
