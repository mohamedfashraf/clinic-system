/*
 * The simulator's on-screen keyboard, iOS 27 style (Liquid Glass: a see-through tray, soft glass keys, keys that slide up
 * when it opens, a rounded pop-up over the key you press). The keys and layouts run on simple-keyboard (MIT,
 * github.com/hodgef/simple-keyboard); the look and the layouts are the iPhone's and iPad's.
 * It slides up when a field in the app gets focus and tells the app how much it covers (window.__cmKeyboard, as the real
 * iPhone app does). The PC's own keyboard keeps working too.
 */
;(() => {
  const s = window.__labSpec
  const phone = s.kind === 'iphone'
  const big = s.model === 'ipad-13' // the 13-inch iPad has a number row, tab and caps lock, like a laptop
  const SK = window.SimpleKeyboard.default || window.SimpleKeyboard

  // ---------- layouts ----------
  // Arabic is written in the order you see the keys, left to right (ض is on the right, as on iOS).
  const AR = ['ج ح خ ه ع غ ف ق ث ص ض', 'ط ك م ن ت ا ل ب ي س ش', 'د ظ ز و ة ى ر ؤ ء ذ']
  const EN = ['q w e r t y u i o p', 'a s d f g h j k l', 'z x c v b n m']
  const NUM = ['1 2 3 4 5 6 7 8 9 0', '- / : ; ( ) $ & @ "', ". , ? ! '"]
  const SYM = ['[ ] { } # % ^ * + =', '_ \\ | ~ < > € £ ¥ •', ". , ? ! '"]
  const up = (r) => r.toUpperCase()
  const phoneLayouts = {
    en: [EN[0], EN[1], `{shift} ${EN[2]} {bksp}`, '{123} {emoji} {space} {enter}'],
    enShift: [up(EN[0]), up(EN[1]), `{shiftOn} ${up(EN[2])} {bksp}`, '{123} {emoji} {space} {enter}'],
    ar: [AR[0], AR[1], `${AR[2]} {bksp}`, '{123} {emoji} {space} {enter}'],
    num: [NUM[0], NUM[1], `{sym} ${NUM[2]} {bksp}`, '{abc} {emoji} {space} {enter}'],
    sym: [SYM[0], SYM[1], `{123b} ${SYM[2]} {bksp}`, '{abc} {emoji} {space} {enter}']
  }
  const padLayouts = big
    ? {
        en: ['` 1 2 3 4 5 6 7 8 9 0 - = {bksp}', `{tab} ${EN[0]} [ ] \\`, `{caps} ${EN[1]} ; ' {enter}`, `{shift} ${EN[2]} , . / {shift}`, '{globe} {123} {mic} {space} {123} {hide}'],
        enShift: ['~ ! @ # $ % ^ & * ( ) _ + {bksp}', `{tab} ${up(EN[0])} { } |`, `{caps} ${up(EN[1])} : " {enter}`, `{shiftOn} ${up(EN[2])} < > ? {shiftOn}`, '{globe} {123} {mic} {space} {123} {hide}'],
        ar: ['ذ ١ ٢ ٣ ٤ ٥ ٦ ٧ ٨ ٩ ٠ - = {bksp}', `{tab} ${AR[0]} \\`, `{caps} ${AR[1]} {enter}`, `{shift} ${AR[2]} . / {shift}`, '{globe} {123} {mic} {space} {123} {hide}'],
        num: ['` 1 2 3 4 5 6 7 8 9 0 - = {bksp}', '{tab} [ ] { } # % ^ * + = \\', '{caps} _ | ~ < > € £ ¥ • {enter}', `{shift} ${NUM[2]} {shift}`, '{globe} {abc} {mic} {space} {abc} {hide}']
      }
    : {
        en: [`${EN[0]} {bksp}`, `${EN[1]} {enter}`, `{shift} ${EN[2]} , . {shift}`, '{123} {globe} {mic} {space} {123} {hide}'],
        enShift: [`${up(EN[0])} {bksp}`, `${up(EN[1])} {enter}`, `{shiftOn} ${up(EN[2])} ! ? {shiftOn}`, '{123} {globe} {mic} {space} {123} {hide}'],
        ar: [`${AR[0]} {bksp}`, `${AR[1]} {enter}`, `${AR[2]} . ،`, '{123} {globe} {mic} {space} {123} {hide}'],
        num: [`${NUM[0]} {bksp}`, `- / : ; ( ) $ & @ {enter}`, `{sym} ${NUM[2]} " {sym}`, '{abc} {globe} {mic} {space} {abc} {hide}'],
        sym: [`${SYM[0]} {bksp}`, `_ \\ | ~ < > € £ ¥ {enter}`, `{123b} ${SYM[2]} • {123b}`, '{abc} {globe} {mic} {space} {abc} {hide}']
      }
  const layouts = phone ? phoneLayouts : padLayouts
  // The number pad for number fields (iPhone; the iPad shows its number keys).
  const PADKEYS = { numeric: ['1 2 3', '4 5 6', '7 8 9', '{blank} 0 {bksp}'], decimal: ['1 2 3', '4 5 6', '7 8 9', '. 0 {bksp}'], tel: ['1 2 3', '4 5 6', '7 8 9', '+ 0 {bksp}'] }
  const PADSUB = { 2: 'ABC', 3: 'DEF', 4: 'GHI', 5: 'JKL', 6: 'MNO', 7: 'PQRS', 8: 'TUV', 9: 'WXYZ' }

  const svg = (w, h, body, fill) => `<svg width="${w}" height="${h}" viewBox="0 0 24 24" fill="${fill ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`
  const icons = {
    shift: svg(22, 22, '<path d="M12 4 4 12h4.5v7h7v-7H20z"/>'),
    shiftOn: svg(22, 22, '<path d="M12 4 4 12h4.5v7h7v-7H20z"/>', true),
    caps: svg(22, 22, '<path d="M12 4 4 12h4.5v4h7v-4H20z"/><path d="M8.5 20h7"/>'),
    bksp: svg(26, 22, '<path d="M9 5h11a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9l-6-7z"/><path d="m12 9 6 6m0-6-6 6"/>'),
    enter: svg(22, 22, '<path d="M20 5v6a3 3 0 0 1-3 3H5"/><path d="m9 10-4 4 4 4"/>'),
    globe: svg(22, 22, '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.8 3 2.8 15 0 18M12 3c-2.8 3-2.8 15 0 18"/>'),
    mic: svg(20, 22, '<rect x="8.5" y="3" width="7" height="11" rx="3.5"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21"/>'),
    emoji: svg(22, 22, '<circle cx="12" cy="12" r="9"/><path d="M8.5 14.5c.9 1.2 2.1 1.8 3.5 1.8s2.6-.6 3.5-1.8"/><path d="M9 9.5h.01M15 9.5h.01" stroke-width="2.4"/>'),
    hide: svg(26, 22, '<rect x="2.5" y="3" width="19" height="12" rx="2"/><path d="M6 7h.01M10 7h.01M14 7h.01M18 7h.01M8 11h8"/><path d="m9.5 18 2.5 2.5 2.5-2.5"/>'),
    tab: svg(22, 22, '<path d="M4 12h14M14 8l4 4-4 4M20 6v12"/>')
  }

  // ---------- look: iOS 27 Liquid Glass ----------
  const keyH = phone ? (s.land ? 34 : 44) : big ? 58 : 60
  const rowGap = phone ? (s.land ? 6 : 11) : 10
  const colGap = phone ? 6 : 9
  const radius = phone ? 10 : 12
  const css = document.createElement('style')
  css.textContent = `
    .kb { direction: ltr; position: absolute; left: 0; right: 0; bottom: 0; z-index: 5; box-sizing: border-box; padding: ${phone ? 8 : 10}px ${phone ? 4 : 8}px 0;
      border-radius: ${phone ? 32 : 24}px ${phone ? 32 : 24}px 0 0; transform: translateY(102%);
      transition: transform .34s cubic-bezier(.2, .85, .25, 1);
      background: linear-gradient(rgba(250, 250, 252, .62), rgba(232, 233, 238, .74));
      backdrop-filter: blur(28px) saturate(180%); -webkit-app-region: no-drag;
      box-shadow: inset 0 1px 0 rgba(255, 255, 255, .9), inset 0 0 0 .5px rgba(255, 255, 255, .5), 0 -8px 30px rgba(0, 0, 0, .06);
      font-family: -apple-system, 'SF Pro Text', 'Segoe UI', system-ui, sans-serif; }
    body[data-dark='1'] .kb { background: linear-gradient(rgba(58, 58, 62, .55), rgba(28, 28, 31, .72));
      box-shadow: inset 0 1px 0 rgba(255, 255, 255, .14), inset 0 0 0 .5px rgba(255, 255, 255, .08), 0 -8px 30px rgba(0, 0, 0, .3); }
    .kb.open { transform: none; }
    .kb .simple-keyboard.hg-theme-default { background: none; padding: 0; border-radius: 0; font-family: inherit; }
    .kb .hg-rows { display: flex; flex-direction: column; gap: ${rowGap}px; }
    .kb .hg-row { gap: ${colGap}px; margin: 0 !important; justify-content: center; }
    .kb .hg-row .hg-button { margin: 0 !important; }
    /* Keys slide up from the bottom when it opens, row after row. */
    .kb .hg-row { transform: translateY(28px); opacity: 0; transition: transform .38s cubic-bezier(.2, .85, .25, 1), opacity .25s; }
    .kb.open .hg-row { transform: none; opacity: 1; }
    ${[0, 1, 2, 3, 4].map((i) => `.kb.open .hg-row:nth-child(${i + 1}) { transition-delay: ${0.03 + (4 - i) * 0.025}s; }`).join('\n')}
    .kb .hg-button { height: ${keyH}px; flex: 1 1 0; min-width: 0; border-radius: ${radius}px; border: 0; padding: 0;
      background: rgba(255, 255, 255, .86); color: #000; font-size: ${phone ? 23 : 21}px; font-weight: 400;
      box-shadow: 0 1px 0 rgba(0, 0, 0, .16), inset 0 1px 0 rgba(255, 255, 255, .9); display: flex; align-items: center; justify-content: center; }
    .kb .hg-button.fn { background: rgba(255, 255, 255, .42); font-size: ${phone ? 16 : 17}px; }
    .kb .hg-button.hg-activeButton { background: rgba(255, 255, 255, .42); }
    .kb .hg-button.fn.hg-activeButton { background: rgba(255, 255, 255, .95); }
    body[data-dark='1'] .kb .hg-button { background: rgba(255, 255, 255, .22); color: #fff; box-shadow: 0 1px 0 rgba(0, 0, 0, .35), inset 0 1px 0 rgba(255, 255, 255, .12); }
    body[data-dark='1'] .kb .hg-button.fn { background: rgba(255, 255, 255, .09); }
    body[data-dark='1'] .kb .hg-button.hg-activeButton { background: rgba(255, 255, 255, .09); }
    body[data-dark='1'] .kb .hg-button.fn.hg-activeButton { background: rgba(255, 255, 255, .3); }
    .kb .hg-button span { pointer-events: none; display: flex; flex-direction: column; align-items: center; line-height: 1; }
    .kb .hg-button small { font-size: 10px; font-weight: 600; letter-spacing: 2px; margin-top: 2px; }
    .kb .w15 { flex-grow: 1.45; } .kb .w2 { flex-grow: 2; } .kb .w25 { flex-grow: 2.5; } .kb .space { flex-grow: ${phone ? 5 : 7}; }
    .kb .blank { visibility: hidden; }
    /* Arabic letters are drawn smaller than Latin ones at the same size: a bit bigger, like on the iPhone. */
    .kb .ar .hg-button:not(.fn):not(.space) { font-size: ${phone ? 26 : 25}px; }
    .kb .pad .hg-button { height: ${phone ? 47 : 56}px; font-size: 26px; }
    .kb-strip { height: ${phone && !s.land ? 72 : s.land && phone ? 20 : 18}px; display: flex; justify-content: space-between; padding: 8px 20px 0; color: rgba(60, 60, 67, .75); }
    body[data-dark='1'] .kb-strip { color: rgba(235, 235, 245, .8); }
    .kb-strip button { border: 0; background: none; color: inherit; padding: 4px; }
    /* iOS 27: a rounded pop-up above the key you press. */
    .kb-pop { position: absolute; z-index: 6; pointer-events: none; display: none; align-items: center; justify-content: center;
      background: #fff; color: #000; border-radius: 12px; font-size: 32px; box-shadow: 0 4px 14px rgba(0, 0, 0, .22); }
    body[data-dark='1'] .kb-pop { background: #6c6c70; color: #fff; }
  `
  document.head.append(css)

  const screenEl = document.getElementById('screen')
  const kb = Object.assign(document.createElement('div'), { className: 'kb' })
  const host = Object.assign(document.createElement('div'), { className: 'simple-keyboard' })
  const strip = Object.assign(document.createElement('div'), { className: 'kb-strip' })
  const pop = Object.assign(document.createElement('div'), { className: 'kb-pop' })
  kb.append(host, strip)
  screenEl.append(kb, pop)
  // Tapping the keyboard never takes the focus away from the field in the app.
  kb.addEventListener('mousedown', (e) => e.preventDefault())

  let lang = s.lang === 'en' ? 'en' : 'ar'
  let page = 'abc' // abc | num | sym
  let shift = false
  let caps = false
  let mode = 'text'
  const send = (k) => window.__labKey(k)

  const display = {
    '{shift}': icons.shift, '{shiftOn}': icons.shiftOn, '{caps}': icons.caps, '{bksp}': icons.bksp, '{globe}': icons.globe, '{mic}': icons.mic,
    '{emoji}': icons.emoji, '{hide}': icons.hide, '{tab}': icons.tab, '{blank}': ' ',
    '{123}': phone ? '123' : '.?123', '{123b}': '123', '{sym}': '#+=', '{abc}': 'ABC',
    '{space}': '', '{enter}': ''
  }
  const fnKeys = '{shift} {shiftOn} {caps} {bksp} {globe} {mic} {emoji} {hide} {tab} {123} {123b} {sym} {abc} {enter}'
  const kbd = new SK(host, {
    layout: { ...layouts, ...PADKEYS },
    layoutName: 'ar',
    display,
    mergeDisplay: false,
    useButtonTag: true,
    preventMouseDownDefault: true,
    disableButtonHold: true,
    buttonTheme: [
      { class: 'fn', buttons: fnKeys },
      { class: 'w15', buttons: phone ? '{shift} {shiftOn} {bksp} {sym} {123b}' : '{tab} {bksp}' },
      { class: 'w2', buttons: phone ? '{123} {abc} {emoji}' : '{caps} {enter} {hide} {globe} {mic}' },
      { class: 'w25', buttons: phone ? '{enter}' : '{shift} {shiftOn} {123} {abc}' },
      { class: 'space', buttons: '{space}' },
      { class: 'blank', buttons: '{blank}' }
    ],
    onKeyPress: (b) => press(b)
  })

  const label = () => ({ '{space}': lang === 'ar' ? 'مسافة' : 'space', '{enter}': phone ? (lang === 'ar' ? 'إدخال' : 'return') : icons.enter })
  function draw() {
    const pad = phone && mode !== 'text'
    const name = pad ? mode : page === 'num' ? 'num' : page === 'sym' ? 'sym' : lang === 'ar' ? 'ar' : shift || caps ? 'enShift' : 'en'
    kbd.setOptions({ layoutName: layouts[name] || PADKEYS[name] ? name : 'num', display: { ...display, ...label() } })
    host.classList.toggle('pad', pad)
    host.classList.toggle('ar', name === 'ar')
    // Number keys show their letters, as on the iPhone's number pad.
    if (pad) for (const b of host.querySelectorAll('.hg-button')) { const n = b.dataset.skbtn; if (PADSUB[n]) b.innerHTML = `<span>${n}<small>${PADSUB[n]}</small></span>` }
    strip.innerHTML = ''
    if (phone && !s.land) {
      const g = Object.assign(document.createElement('button'), { innerHTML: pad ? icons.hide : icons.globe })
      g.addEventListener('mousedown', (e) => e.preventDefault())
      g.addEventListener('click', () => (pad ? send('Hide') : press('{globe}')))
      strip.append(g, Object.assign(document.createElement('button'), { innerHTML: icons.mic }))
    }
  }

  function press(b) {
    if (b === '{shift}' || b === '{shiftOn}') { if (lang === 'ar') return; shift = !shift; caps = false; return draw() }
    if (b === '{caps}') { caps = !caps; shift = false; return draw() }
    if (b === '{123}' || b === '{123b}') { page = 'num'; return draw() }
    if (b === '{sym}') { page = 'sym'; return draw() }
    if (b === '{abc}') { page = 'abc'; return draw() }
    if (b === '{globe}') { lang = lang === 'en' ? 'ar' : 'en'; page = 'abc'; shift = false; return draw() }
    if (b === '{bksp}') return send('Backspace')
    if (b === '{enter}') return send('Enter')
    if (b === '{hide}') return send('Hide')
    if (b === '{tab}') return send('\t')
    if (b === '{space}') return send(' ')
    if (b === '{mic}' || b === '{emoji}' || b === '{blank}') return
    send(b)
    if (shift && !caps) { shift = false; draw() }
  }

  // The pop-up over a pressed letter (not on iPad, which has none).
  host.addEventListener('pointerdown', (e) => {
    const b = e.target.closest('.hg-button')
    if (!phone || !b || b.classList.contains('fn') || b.classList.contains('space') || host.classList.contains('pad')) return
    const r = b.getBoundingClientRect()
    const box = screenEl.getBoundingClientRect()
    const z = s.scale
    const w = (r.width / z) * 1.5
    const h = (r.height / z) * 1.25
    Object.assign(pop.style, { display: 'flex', width: w + 'px', height: h + 'px', left: (r.left - box.left) / z + r.width / z / 2 - w / 2 + 'px', top: (r.top - box.top) / z - h - 6 + 'px' })
    pop.textContent = b.textContent
  })
  addEventListener('pointerup', () => (pop.style.display = 'none'))

  let shown = false
  window.__labKb = (m) => {
    if (m) {
      const again = shown && m === mode
      mode = m
      if (!again) { page = !phone && m !== 'text' ? 'num' : 'abc'; shift = lang === 'en' && m === 'text'; caps = false; draw() }
      kb.classList.add('open')
      shown = true
      // Once it has slid up, the app is told how much of the screen it covers.
      setTimeout(() => window.__labKey({ kb: kb.offsetHeight }), 340)
    } else if (shown) {
      shown = false
      kb.classList.remove('open')
      window.__labKey({ kb: 0 })
    }
  }
  draw()
})()
