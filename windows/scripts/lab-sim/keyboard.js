/*
 * The simulator's on-screen keyboard, drawn like iOS 26's: rounded keys on a soft grey (or dark) tray, a globe to switch
 * Arabic/English, 123 for numbers and symbols, and a number pad for number fields. It slides up when a field in the app
 * gets focus and tells the app how much it covers (window.__cmKeyboard, as the real iPhone app does). The PC's own
 * keyboard keeps working too.
 */
;(() => {
  const s = window.__labSpec
  const phone = s.kind === 'iphone'
  const keyH = phone ? (s.land ? 34 : 45) : 54
  const gap = phone ? (s.land ? 6 : 11) : 9
  // iPhone upright: the globe and the microphone sit under the keys, above the home bar.
  const strip = phone && !s.land ? 74 : s.land ? 22 : 20

  const L = {
    en: [['q', 'w', 'e', 'r', 't', 'y', 'u', 'i', 'o', 'p'], ['a', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l'], ['z', 'x', 'c', 'v', 'b', 'n', 'm']],
    ar: [['ض', 'ص', 'ث', 'ق', 'ف', 'غ', 'ع', 'ه', 'خ', 'ح', 'ج'], ['ش', 'س', 'ي', 'ب', 'ل', 'ا', 'ت', 'ن', 'م', 'ك', 'ط'], ['ذ', 'ء', 'ؤ', 'ر', 'ى', 'ة', 'و', 'ز', 'ظ', 'د']],
    num: [['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'], ['-', '/', ':', ';', '(', ')', '$', '&', '@', '"'], ['.', ',', '?', '!', "'"]],
    sym: [['[', ']', '{', '}', '#', '%', '^', '*', '+', '='], ['_', '\\', '|', '~', '<', '>', '€', '£', '¥', '•'], ['.', ',', '?', '!', "'"]]
  }
  const PAD = [['1', ''], ['2', 'ABC'], ['3', 'DEF'], ['4', 'GHI'], ['5', 'JKL'], ['6', 'MNO'], ['7', 'PQRS'], ['8', 'TUV'], ['9', 'WXYZ']]
  const icon = {
    shift: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M12 3 3 12h5v8h8v-8h5z"/></svg>',
    shiftOn: '<svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M12 3 3 12h5v8h8v-8h5z"/></svg>',
    del: '<svg width="26" height="20" viewBox="0 0 26 20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round"><path d="M8 2h15a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H8l-7-8z"/><path d="m12 6 8 8m0-8-8 8"/></svg>',
    ret: '<svg width="22" height="20" viewBox="0 0 24 20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21 3v7a3 3 0 0 1-3 3H4"/><path d="m8 8-5 5 5 5"/></svg>',
    globe: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><circle cx="12" cy="12" r="9.5"/><path d="M2.5 12h19M12 2.5c3 3.2 3 15.8 0 19M12 2.5c-3 3.2-3 15.8 0 19"/></svg>',
    mic: '<svg width="20" height="24" viewBox="0 0 20 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><rect x="6" y="1.5" width="8" height="13" rx="4"/><path d="M2.5 11a7.5 7.5 0 0 0 15 0M10 18.5V22"/></svg>',
    emoji: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><circle cx="12" cy="12" r="9.5"/><path d="M8 14.5c1 1.4 2.4 2 4 2s3-.6 4-2"/><circle cx="9" cy="9.5" r=".6" fill="currentColor"/><circle cx="15" cy="9.5" r=".6" fill="currentColor"/></svg>',
    hide: '<svg width="26" height="22" viewBox="0 0 26 22" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="1" y="1" width="24" height="14" rx="2.5"/><path d="M5 5h1M9 5h1M13 5h1M17 5h1M21 5h0M7 11h12" stroke-linecap="round"/><path d="m10 18 3 3 3-3" stroke-linecap="round" stroke-linejoin="round"/></svg>'
  }

  const css = document.createElement('style')
  css.textContent = `
    .kb { position: absolute; left: 0; right: 0; bottom: 0; z-index: 5; padding: 8px 4px 0; box-sizing: border-box;
      background: rgba(209, 212, 219, .96); border-radius: 26px 26px 0 0; transform: translateY(105%);
      transition: transform .28s cubic-bezier(.2, .8, .2, 1); font-family: -apple-system, 'Segoe UI', system-ui, sans-serif;
      box-shadow: 0 -1px 0 rgba(255, 255, 255, .6) inset; -webkit-app-region: no-drag; }
    .kb.open { transform: none; }
    body[data-dark='1'] .kb { background: rgba(43, 43, 46, .97); box-shadow: 0 -1px 0 rgba(255, 255, 255, .08) inset; }
    .kb-row { display: flex; justify-content: center; gap: ${phone ? 6 : 8}px; margin-bottom: ${gap}px; }
    .kb-key { flex: 1 1 0; max-width: ${phone ? (s.land ? 64 : 36) : 72}px; height: ${keyH}px; border: 0; padding: 0; border-radius: ${phone ? 9 : 10}px;
      background: #fff; color: #000; font: 400 ${phone ? 24 : 22}px/1 inherit; box-shadow: 0 1px 0 rgba(0, 0, 0, .28);
      display: grid; place-items: center; cursor: default; }
    .kb-key.fn { background: #abb0ba; font-size: 16px; }
    .kb-key.wide { max-width: none; flex: 0 0 ${phone ? 46 : 92}px; }
    .kb-key.space { max-width: none; flex: 1 1 auto; font-size: 16px; }
    .kb-key.ret { max-width: none; flex: 0 0 ${phone ? 92 : 120}px; font-size: 16px; }
    .kb-key:active, .kb-key.down { background: #abb0ba; }
    .kb-key.fn:active, .kb-key.fn.down { background: #fff; }
    body[data-dark='1'] .kb-key { background: #6b6b6f; color: #fff; box-shadow: 0 1px 0 rgba(0, 0, 0, .5); }
    body[data-dark='1'] .kb-key.fn { background: #46464a; }
    body[data-dark='1'] .kb-key:active { background: #46464a; }
    body[data-dark='1'] .kb-key.fn:active { background: #6b6b6f; }
    .kb-strip { height: ${strip}px; display: flex; justify-content: space-between; align-items: flex-start; padding: 6px 22px 0; color: #4b5563; }
    body[data-dark='1'] .kb-strip { color: #d4d4d8; }
    .kb-strip button { border: 0; background: none; color: inherit; padding: 4px; cursor: default; }
    .kb-pad .kb-key { max-width: none; height: ${phone ? 46 : 56}px; flex-direction: column; font-size: 25px; display: flex; justify-content: center; align-items: center; }
    .kb-pad .kb-key small { font-size: 10px; font-weight: 600; letter-spacing: 2px; margin-top: 1px; }
    .kb-pad .kb-key.blank { background: transparent; box-shadow: none; }
  `
  document.head.append(css)

  const kb = Object.assign(document.createElement('div'), { className: 'kb' })
  const screenEl = document.getElementById('screen')
  screenEl.append(kb)
  // Tapping a key must not take the focus away from the field in the app.
  kb.addEventListener('mousedown', (e) => e.preventDefault())

  let lang = s.lang === 'en' ? 'en' : 'ar'
  let page = 'abc' // abc | num | sym
  let shift = false
  let mode = null // the field's kind: text | numeric | decimal | tel

  const key = (html, cls, on) => {
    const b = Object.assign(document.createElement('button'), { className: 'kb-key ' + (cls || ''), innerHTML: html })
    b.addEventListener('click', on)
    return b
  }
  const send = (k) => window.__labKey(k)
  const row = (keys, extra) => {
    const r = Object.assign(document.createElement('div'), { className: 'kb-row' })
    for (const k of keys) r.append(k)
    if (extra) extra(r)
    return r
  }

  function draw() {
    kb.innerHTML = ''
    kb.classList.remove('kb-pad')
    if (mode === 'numeric' || mode === 'decimal' || mode === 'tel') return drawPad()
    // Arabic runs right to left: ض is the key on the right.
    const rows = (page === 'abc' ? L[lang] : L[page]).map((r) => (page === 'abc' && lang === 'ar' ? [...r].reverse() : r))
    const letter = (c) => key(shift && page === 'abc' ? c.toUpperCase() : c, '', () => { send(shift && page === 'abc' ? c.toUpperCase() : c); if (shift) { shift = false; draw() } })
    kb.append(row(rows[0].map(letter)))
    kb.append(row(rows[1].map(letter)))
    const left = page === 'abc'
      ? (lang === 'en' ? key(shift ? icon.shiftOn : icon.shift, 'fn wide', () => { shift = !shift; draw() }) : null)
      : key(page === 'num' ? '#+=' : '123', 'fn wide', () => { page = page === 'num' ? 'sym' : 'num'; draw() })
    const third = [left, ...rows[2].map(letter), key(icon.del, 'fn wide', () => send('Backspace'))].filter(Boolean)
    kb.append(row(third))
    const bottom = [
      key(page === 'abc' ? '123' : (lang === 'ar' ? 'أ ب ت' : 'ABC'), 'fn wide', () => { page = page === 'abc' ? 'num' : 'abc'; draw() }),
      phone && !s.land ? key(icon.emoji, 'fn wide', () => {}) : key(icon.globe, 'fn wide', () => { lang = lang === 'en' ? 'ar' : 'en'; page = 'abc'; draw() }),
      key(lang === 'ar' ? 'مسافة' : 'space', 'space', () => send(' ')),
      key(lang === 'ar' ? 'إدخال' : 'return', 'fn ret', () => send('Enter'))
    ]
    if (!phone) bottom.push(key(icon.hide, 'fn wide', () => send('Hide')))
    kb.append(row(bottom))
    stripRow()
  }
  function drawPad() {
    kb.classList.add('kb-pad')
    for (let i = 0; i < 3; i++) kb.append(row(PAD.slice(i * 3, i * 3 + 3).map(([n, l]) => key(`${n}${l ? `<small>${l}</small>` : ''}`, '', () => send(n)))))
    const dot = mode === 'decimal' ? key('.', '', () => send('.')) : mode === 'tel' ? key('+', '', () => send('+')) : key('', 'blank', () => {})
    kb.append(row([dot, key('0', '', () => send('0')), key(icon.del, 'fn', () => send('Backspace'))]))
    stripRow(true)
  }
  function stripRow(pad) {
    const st = Object.assign(document.createElement('div'), { className: 'kb-strip' })
    if (phone && !s.land) {
      const g = Object.assign(document.createElement('button'), { innerHTML: pad ? icon.hide : icon.globe })
      g.addEventListener('click', () => (pad ? send('Hide') : ((lang = lang === 'en' ? 'ar' : 'en'), (page = 'abc'), draw())))
      st.append(g, Object.assign(document.createElement('button'), { innerHTML: icon.mic }))
    }
    kb.append(st)
  }

  let shown = false
  window.__labKb = (m) => {
    if (m) {
      const again = shown && m === mode
      mode = m
      if (!again) { page = 'abc'; shift = false; draw() }
      kb.classList.add('open')
      shown = true
      // Once it has slid up, the app is told how much of the screen it covers.
      setTimeout(() => window.__labKey({ kb: kb.offsetHeight }), 280)
    } else if (shown) {
      shown = false
      kb.classList.remove('open')
      window.__labKey({ kb: 0 })
    }
  }
})()
