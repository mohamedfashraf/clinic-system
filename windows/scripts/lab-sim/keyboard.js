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
        // Measured on the owner's iPad Air 11-inch (iPadOS 27, 2026-12-19): numbers and symbols sit small above the letters.
        en: [`{tab} ${EN[0]} {bksp}`, `{lang} ${EN[1]} {enter}`, `{shift} ${EN[2]} , . {shift}`, '{globe} {123} {mic} {space} {123} {hide}'],
        enShift: [`{tab} ${up(EN[0])} {bksp}`, `{lang} ${up(EN[1])} {enter}`, `{shiftOn} ${up(EN[2])} , . {shiftOn}`, '{globe} {123} {mic} {space} {123} {hide}'],
        ar: [`{tab} ${AR[0]} {bksp}`, `{lang} ${AR[1]} {enter}`, `{shift} ${AR[2]} . {shift}`, '{globe} {123} {mic} {space} {123} {hide}'],
        num: [`{tab} ${NUM[0]} {bksp}`, `{lang} @ # £ & * ( ) ' " {enter}`, `{sym} % - + = / ; : , . {sym}`, '{globe} {abc} {mic} {space} {abc} {hide}'],
        sym: [`{tab} ${SYM[0]} {bksp}`, `{lang} _ \\ | ~ < > € $ ¥ {enter}`, `{123b} • … ¿ ¡ ‘ ’ « » {123b}`, '{globe} {abc} {mic} {space} {abc} {hide}']
      }
  const layouts = phone ? phoneLayouts : padLayouts
  // The number pad for number fields (iPhone; the iPad shows its number keys).
  const PADKEYS = { numeric: ['1 2 3', '4 5 6', '7 8 9', '{blank} 0 {bksp}'], decimal: ['1 2 3', '4 5 6', '7 8 9', '. 0 {bksp}'], tel: ['1 2 3', '4 5 6', '7 8 9', '+ 0 {bksp}'] }
  // The small grey sign above each letter on the iPad (pull the key down to type it).
  const HINT = Object.fromEntries([...'qwertyuiop'].map((c, i) => [c, '1234567890'[i]]).concat([...'asdfghjkl'].map((c, i) => [c, '@#£&*()\'"'[i]]), [...'zxcvbnm'].map((c, i) => [c, '%-+=/;:'[i]]), [[',', '!'], ['.', '?']]))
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

  // ---------- size: Apple's own iOS 27 keyboard, measured ----------
  // iPhone numbers from the Hex and Dictus keyboard projects, which measured Apple's keyboard pixel by pixel on iOS 26.5/27.2
  // (github.com/anomalyco/hex/pull/2178, github.com/getdictus/dictus-ios/pull/1026). iPad: nobody has published Apple's
  // numbers: the sideways iPad was measured on the owner's own iPad Air 11-inch; upright follows it until measured too.
  const max = s.model === 'iphone-max'
  const G = phone
    ? s.land
      ? { edge: max ? 121 : 79, gap: 6, keyH: 32, pitch: 40, bar: 50, under: 2, radius: 8, font: 21.5, fnFont: 15.5 }
      : { edge: max ? 6.67 : 6.5, gap: 6, keyH: max ? 45 : 43, pitch: max ? 56 : 54, bar: 51, under: max ? 80 : 78, radius: 8, font: 24.5, fnFont: 17.75 }
    : s.land // iPad sideways: measured on the owner's iPad Air 11-inch (keyboard 422 tall, keys 72, letters 79 wide, 14 apart)
      ? { edge: 15, gap: 14, keyH: big ? 64 : 72, pitch: big ? 76 : 84.5, bar: 66, under: 31, radius: 12, font: 26, fnFont: 18, hint: 15 }
      : { edge: 10, gap: 10, keyH: big ? 50 : 54, pitch: big ? 60 : 64, bar: 56, under: 20, radius: 11, font: 22, fnFont: 16, hint: 13 } // upright: not measured yet
  const rowGap = G.pitch - G.keyH
  const css = document.createElement('style')
  css.textContent = `
    .kb { direction: ltr; position: absolute; left: 0; right: 0; bottom: 0; z-index: 5; box-sizing: border-box;
      padding: ${G.bar}px ${G.edge}px ${G.under}px; transform: translateY(102%);
      border-radius: ${phone ? 30 : 22}px ${phone ? 30 : 22}px 0 0;
      transition: transform .34s cubic-bezier(.2, .85, .25, 1);
      /* Liquid Glass: a see-through tray over the page. */
      background: rgba(242, 242, 246, .72); backdrop-filter: blur(30px) saturate(180%); -webkit-app-region: no-drag;
      box-shadow: inset 0 .5px 0 rgba(255, 255, 255, .95), 0 -6px 24px rgba(0, 0, 0, .05);
      font-family: -apple-system, 'SF Pro Text', 'Segoe UI', system-ui, sans-serif; }
    body[data-dark='1'] .kb { background: rgba(30, 30, 32, .74); box-shadow: inset 0 .5px 0 rgba(255, 255, 255, .16), 0 -6px 24px rgba(0, 0, 0, .3); }
    .kb.open { transform: none; }
    .kb .simple-keyboard.hg-theme-default { background: none; padding: 0; border-radius: 0; font-family: inherit; font-size: ${G.font}px; }
    /* The library's "button.hg-button { font-size: inherit }" outranks a plain .hg-button rule, so the size is set on the keyboard above. */
    .kb button.hg-button { font-family: inherit; }
    .kb .hg-rows { display: flex; flex-direction: column; gap: ${rowGap}px; }
    .kb .hg-row { gap: ${G.gap}px; margin: 0 !important; justify-content: center; }
    .kb .hg-row .hg-button.hg-button { margin: 0; } /* beats the library's 5px key margin; placeKeys still sets its own */
    /* Keys slide up from the bottom when it opens, row after row (iOS 27). */
    .kb .hg-row { transform: translateY(28px); opacity: 0; transition: transform .38s cubic-bezier(.2, .85, .25, 1), opacity .25s; }
    .kb.open .hg-row { transform: none; opacity: 1; }
    ${[0, 1, 2, 3, 4].map((i) => `.kb.open .hg-row:nth-child(${i + 1}) { transition-delay: ${0.03 + (4 - i) * 0.025}s; }`).join('\n')}
    /* iOS 27 keys: white (all of them, in light mode), no shadow, no edge; grey only while pressed. */
    .kb .hg-button { height: ${G.keyH}px; flex: 1 1 0; min-width: 0; border-radius: ${G.radius}px; border: 0; padding: 0; box-shadow: none;
      background: #fff; color: #000; font-size: ${G.font}px; font-weight: 400; display: flex; align-items: center; justify-content: center; }
    .kb .hg-button.fn { font-size: ${G.fnFont}px; }
    .kb .hg-button.hg-activeButton { background: rgb(222, 222, 222); }
    .kb .hg-button.fn.hg-activeButton, .kb .hg-button.space.hg-activeButton { background: rgb(197, 197, 201); }
    body[data-dark='1'] .kb .hg-button { background: rgb(61, 61, 61); color: #fff; }
    body[data-dark='1'] .kb .hg-button.hg-activeButton { background: rgb(105, 105, 105); }
    body[data-dark='1'] .kb .hg-button.fn.hg-activeButton, body[data-dark='1'] .kb .hg-button.space.hg-activeButton { background: rgb(131, 131, 131); }
    .kb .hg-button svg { width: 1.1em; height: 1.1em; }
    .kb .hg-button span { pointer-events: none; display: flex; flex-direction: column; align-items: center; line-height: 1; }
    .kb .hg-button small { font-size: 10px; font-weight: 600; letter-spacing: 2px; margin-top: 2px; }
    .kb .w15 { flex-grow: 1.45; } .kb .w2 { flex-grow: 2; } .kb .w25 { flex-grow: 2.5; } .kb .space { flex-grow: 7; }
    .kb .blank { visibility: hidden; }
    .kb .ar .hg-button:not(.fn):not(.space) { font-size: ${G.font + 1}px; }
    .kb .pad .hg-button { font-size: 26px; }
    /* iPad (iPadOS 27): darker solid tray, grey keys, signs above the letters, key names in the bottom corners. */
    body[data-dark='1'] .kb.ipad { background: rgba(33, 33, 34, .97); }
    body[data-dark='1'] .kb.ipad .hg-button { background: rgb(68, 68, 68); }
    .kb.ipad .hg-button { position: relative; }
    .kb.ipad .hg-button .main { position: absolute; left: 0; right: 0; top: 70%; transform: translateY(-50%); text-align: center; font-style: normal; line-height: 1; }
    .kb.ipad .hg-button .hint { position: absolute; left: 0; right: 0; top: 27%; transform: translateY(-50%); text-align: center; font-size: ${G.hint}px; font-style: normal; line-height: 1; color: rgba(60, 60, 67, .55); }
    body[data-dark='1'] .kb.ipad .hg-button .hint { color: rgba(235, 235, 245, .5); }
    .kb.ipad .hg-button.fn { align-items: flex-end; padding: 0 ${G.keyH * 0.18}px ${G.keyH * 0.17}px; }
    .kb.ipad .hg-button.at-l { justify-content: flex-start; } .kb.ipad .hg-button.at-r { justify-content: flex-end; }
    .kb.ipad .hg-button.fn svg { width: 1.35em; height: 1.35em; }
    .kb.ipad .hg-button .sp { position: absolute; right: 10px; bottom: 6px; font-size: 11px; font-style: normal; opacity: .55; letter-spacing: .5px; }
    .kb-bar { position: absolute; left: 0; right: 0; top: 0; height: ${G.bar}px; display: none; align-items: center; padding: 0 ${G.edge + 12}px; box-sizing: border-box;
      color: rgba(60, 60, 67, .7); font-size: ${G.fnFont}px; }
    body[data-dark='1'] .kb-bar { color: rgba(235, 235, 245, .7); }
    .kb.ipad .kb-bar { display: flex; }
    .kb-bar .tools, .kb-bar .arrows { display: flex; gap: 26px; flex: 0 0 22%; } .kb-bar .arrows { justify-content: flex-end; }
    .kb-bar .words { flex: 1; display: flex; }
    .kb-bar .words button { flex: 1; border: 0; background: none; color: inherit; font: inherit; font-size: ${G.fnFont + 1}px; color: rgba(0, 0, 0, .85); }
    body[data-dark='1'] .kb-bar .words button { color: rgba(255, 255, 255, .88); }
    .kb-bar .words button + button { border-left: 1px solid rgba(128, 128, 128, .35); }
    .kb-strip { position: absolute; left: 0; right: 0; bottom: 0; height: ${phone && !s.land ? G.under : 0}px; display: flex; justify-content: space-between;
      padding: 10px 22px 0; box-sizing: border-box; color: rgba(60, 60, 67, .8); }
    body[data-dark='1'] .kb-strip { color: rgba(235, 235, 245, .85); }
    .kb-strip button { border: 0; background: none; color: inherit; padding: 4px; height: 34px; }
    /* iOS 27 pop-up: a rounded bubble over the key you press (23 wider than the key, 65 tall, corner 12). */
    .kb-pop { position: absolute; z-index: 6; pointer-events: none; display: none; align-items: center; justify-content: center;
      background: #fff; color: #000; border-radius: 12px; font-size: 36.5px; box-shadow: 0 2px 12px rgba(0, 0, 0, .2); }
    body[data-dark='1'] .kb-pop { background: rgb(105, 105, 105); color: #fff; }
  `
  // After simple-keyboard's own stylesheet, so these sizes win.
  document.body.append(css)

  const screenEl = document.getElementById('screen')
  const kb = Object.assign(document.createElement('div'), { className: 'kb' })
  const host = Object.assign(document.createElement('div'), { className: 'simple-keyboard' })
  const strip = Object.assign(document.createElement('div'), { className: 'kb-strip' })
  const pop = Object.assign(document.createElement('div'), { className: 'kb-pop' })
  const bar = Object.assign(document.createElement('div'), { className: 'kb-bar' })
  if (!phone) kb.classList.add('ipad')
  kb.append(bar, host, strip)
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
    '{space}': '\u00a0', '{enter}': ''
  }
  const fnKeys = '{lang} {shift} {shiftOn} {caps} {bksp} {globe} {mic} {emoji} {hide} {tab} {123} {123b} {sym} {abc} {enter}'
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

  function placeKeys() {
    if (!phone || host.classList.contains('pad')) return
    const inner = s.w - 2 * G.edge
    const rows = host.querySelectorAll('.hg-row')
    const first = rows[0].querySelectorAll('.hg-button').length
    const W = (inner - (first - 1) * G.gap) / first // a letter key
    const W10 = (inner - 9 * G.gap) / 10 // a letter key on a 10-key row: Apple's bottom row follows it
    for (const b of host.querySelectorAll('.hg-button')) { b.style.flex = '0 0 auto'; b.style.width = W + 'px'; b.style.marginLeft = b.style.marginRight = '' }
    // Row 3: shift and delete wider, with the extra room between them and the letters.
    const r3 = [...rows[2].querySelectorAll('.hg-button')]
    const letters3 = r3.filter((b) => !b.classList.contains('fn'))
    const fns = r3.filter((b) => b.classList.contains('fn'))
    const fnW = s.land ? W * 1.33 : W * 1.27
    for (const b of fns) b.style.width = fnW + 'px'
    if (fns.length === 2) {
      const spare = (inner - letters3.length * W - (r3.length - 1) * G.gap - 2 * fnW) / 2
      fns[0].style.marginRight = fns[1].style.marginLeft = Math.max(0, spare) + 'px'
    } else if (fns.length === 1) fns[0].style.width = Math.max(fnW, inner - letters3.length * W - (r3.length - 1) * G.gap) + 'px'
    // Row 4 (Apple's places): upright, 123 and emoji end where z ends, space runs x..n, return m..edge;
    // sideways, 123 on q, emoji on w, space e..i, return o..p.
    const r4 = [...rows[3].querySelectorAll('.hg-button')]
    const span = (n) => n * W10 + (n - 1) * G.gap
    if (s.land) { r4[0].style.width = r4[1].style.width = W10 + 'px'; r4[2].style.width = span(5) + 'px'; r4[3].style.width = span(2) + 'px' }
    else {
      const left = W10 * 1.27 + (inner - 7 * W10 - 8 * G.gap - 2 * W10 * 1.27) / 2 + G.gap + W10 // shift + room + z
      r4[0].style.width = r4[1].style.width = (left - G.gap) / 2 + 'px'
      r4[2].style.width = span(5) + 'px'
      r4[3].style.width = inner - left - span(5) - 2 * G.gap + 'px'
    }
  }

  // iOS 26/27: the space bar has no label, return is an arrow.
  const label = () => ({ '{space}': '\u00a0', '{enter}': icons.enter, '{lang}': lang === 'en' ? 'ابج' : 'ABC' })

  // iPad key widths, from the owner's iPad (sideways, in points): letter 79, tab and delete 102.5, language 130.5,
  // return 167.5, left shift 172, right shift 125.5, globe/123/mic 80, space 601, right 123 and hide 119.5.
  const PADW = { '{tab}': 102.5, '{bksp}': 102.5, '{lang}': 130.5, '{enter}': 167.5, '{globe}': 80, '{mic}': 80, '{space}': 601, '{hide}': 119.5, '{caps}': 130.5 }
  function placePad() {
    if (phone || host.classList.contains('pad')) return
    for (const row of host.querySelectorAll('.hg-row')) {
      const keys = [...row.querySelectorAll('.hg-button')]
      keys.forEach((b, i) => {
        const k = b.dataset.skbtn
        const left = i < keys.length / 2
        let w = PADW[k] ?? 79
        if (/^\{(shift|shiftOn|sym|123b)\}$/.test(k)) w = left ? 172 : 125.5
        if (k === '{123}' || k === '{abc}') w = left ? 80 : 119.5
        b.dataset.w = w
        b.classList.toggle('at-l', left); b.classList.toggle('at-r', !left)
        if (b.classList.contains('fn')) return
        if (k === '{space}') { b.innerHTML = '<i class="sp">' + (lang === 'en' ? 'EN' : 'AR') + '</i>'; return }
        const h = page === 'abc' && lang === 'en' ? HINT[k.toLowerCase()] : null
        b.innerHTML = (h ? '<i class="hint">' + h + '</i>' : '') + '<i class="main">' + k + '</i>'
      })
      const sum = keys.reduce((n, b) => n + +b.dataset.w, 0)
      const k = (s.w - 2 * G.edge - (keys.length - 1) * G.gap) / sum
      for (const b of keys) { b.style.flex = '0 0 auto'; b.style.boxSizing = 'border-box'; b.style.width = +b.dataset.w * k + 'px' }
    }
    // The bar above the keys: undo, redo, paste; three word ideas; up and down.
    const words = lang === 'en' ? ['I', 'the', 'I’m'] : ['في', 'من', 'على']
    bar.innerHTML = '<div class="tools">' + svg(22, 22, '<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>') + svg(22, 22, '<path d="m15 14 5-5-5-5"/><path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13"/>') +
      svg(22, 22, '<rect x="8" y="8" width="12" height="13" rx="2"/><path d="M16 8V5a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h2"/>') + '</div><div class="words">' +
      words.map((w) => '<button>' + w + '</button>').join('') + '</div><div class="arrows">' + svg(22, 22, '<path d="m6 15 6-6 6 6"/>') + svg(22, 22, '<path d="m6 9 6 6 6-6"/>') + '</div>'
    for (const w of bar.querySelectorAll('.words button')) w.addEventListener('click', () => send(w.textContent + ' '))
  }
  function draw() {
    const pad = phone && mode !== 'text'
    const name = pad ? mode : page === 'num' ? 'num' : page === 'sym' ? 'sym' : lang === 'ar' ? 'ar' : shift || caps ? 'enShift' : 'en'
    kbd.setOptions({ layoutName: layouts[name] || PADKEYS[name] ? name : 'num', display: { ...display, ...label() } })
    host.classList.toggle('pad', pad)
    host.classList.toggle('ar', name === 'ar')
    placeKeys()
    placePad()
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
    if (b === '{globe}' || b === '{lang}') { lang = lang === 'en' ? 'ar' : 'en'; page = 'abc'; shift = false; return draw() }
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
    const w = r.width / z + 23.33
    const h = 65
    Object.assign(pop.style, { display: 'flex', width: w + 'px', height: h + 'px', left: (r.left - box.left) / z + r.width / z / 2 - w / 2 + 'px', top: (r.top - box.top) / z - h - 3.5 + 'px' })
    pop.textContent = b.textContent
  })
  addEventListener('pointerup', () => (pop.style.display = 'none'))

  let shown = false
  window.__labKb = (m) => {
    if (m) {
      const again = shown && m === mode
      mode = m
      if (!again) { page = !phone && m !== 'text' ? 'num' : 'abc'; shift = phone && lang === 'en' && m === 'text'; caps = false; draw() }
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
