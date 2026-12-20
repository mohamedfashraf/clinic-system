import { describe, expect, it } from 'vitest'
import { readFileSync, readdirSync } from 'fs'
import { join } from 'path'

// The look's rules (CLAUDE.md "Corners"), checked so a change can't quietly break them again.
const SRC = join(__dirname, '../src/renderer/src')
const css = readFileSync(join(SRC, 'styles.css'), 'utf8').replace(/\r\n/g, '\n')
const tsx = (dir: string): [string, string][] =>
  readdirSync(join(SRC, dir)).filter((f) => f.endsWith('.tsx')).map((f) => [`${dir}/${f}`, readFileSync(join(SRC, dir, f), 'utf8').replace(/\r\n/g, '\n')])
const screens = [...tsx('pages'), ...tsx('components'), ['App.tsx', readFileSync(join(SRC, 'App.tsx'), 'utf8')] as [string, string]]

describe('one corner rule', () => {
  it('the one corner is the same in the styles and in the theme', () => {
    const cssCorner = css.match(/--cm-corner:\s*(\d+)px/)?.[1]
    const themeCorner = screens.find(([f]) => f === 'App.tsx')![1].match(/radius:\s*\{\s*sm:\s*'(\d+)px'/)?.[1]
    expect(cssCorner).toBeTruthy()
    expect(themeCorner).toBe(cssCorner)
  })

  it('no corner size is typed by hand in the styles', () => {
    // Allowed by hand: dots (50%), the tiny lines drawn in the receipt picture, and the scrollbar.
    const allowed = ['.paper i', '::-webkit-scrollbar-thumb']
    const bad: string[] = []
    let selector = ''
    css.split('\n').forEach((line, i) => {
      if (line.includes('{')) selector = line
      const m = line.match(/border(?:-[a-z]+)*-radius:\s*([^;]+);/)
      if (!m || /var\(--/.test(m[1]) || m[1].trim() === '50%' || m[1].trim() === '0') return
      if (!allowed.some((a) => selector.includes(a))) bad.push(`styles.css:${i + 1} ${selector.trim()} ${m[1]}`)
    })
    expect(bad, 'use var(--cm-corner), var(--cm-corner-button), var(--cm-corner-small) or var(--mantine-radius-sm)').toEqual([])
  })

  it('no corner size is set by hand on the screens', () => {
    // Allowed: the bell's count dot, chart bars, and a square photo placeholder.
    const ok = [/<Indicator\b.*radius="xl"/, /<Bar\b.*radius=\{\[4, 4, 0, 0\]\}/, /<Skeleton\b.*radius=\{0\}/]
    const bad: string[] = []
    for (const [f, src] of screens) {
      src.split('\n').forEach((line, i) => {
        const value = line.match(/borderRadius:\s*([^,}]+)/)?.[1]
        const radius = /\bradius=(?!"sm"|'sm'|\{'sm'\})/.test(line) || (value !== undefined && !/var\(--/.test(value))
        if (radius && !ok.some((r) => r.test(line))) bad.push(`${f}:${i + 1} ${line.trim().slice(0, 100)}`)
      })
    }
    expect(bad, 'leave the corner to the theme, or use var(--mantine-radius-sm)').toEqual([])
  })
})

describe('shared pieces', () => {
  it('a pop-up saves with the shared save bar (FormSave in components/SaveBar.tsx), never its own Save button', () => {
    const bad: string[] = []
    for (const [f, src] of screens) {
      if (f === 'components/SaveBar.tsx') continue
      const lines = src.split('\n')
      lines.forEach((line, i) => {
        if (/<Button\b[^>]*type="submit"/.test(line) && /common\.save'/.test(line + (lines[i + 1] ?? ''))) bad.push(`${f}:${i + 1}`)
      })
    }
    expect(bad, 'use <FormSave onCancel=... /> at the end of the form').toEqual([])
  })

  it('a card with a title uses SectionCard, so every title looks the same', () => {
    const bad: string[] = []
    for (const [f, src] of screens) {
      const lines = src.split('\n')
      lines.forEach((line, i) => {
        if (/<Card withBorder[^>]*>\s*$/.test(line) && /^\s*(<Group[^>]*>\s*(<\w+ \/>)?)?<Text fw=\{600\}[^>]*>.*<\/Text>(<\/Group>)?\s*$/.test(lines[i + 1] ?? '')) bad.push(`${f}:${i + 1}`)
      })
    }
    expect(bad, 'use <SectionCard title=...> (components/SectionCard.tsx)').toEqual([])
  })

  it('a number card uses StatCard, so every number reads the same', () => {
    const bad = screens.filter(([f, src]) => f !== 'components/StatCard.tsx' && /function Stat\w*\(/.test(src)).map(([f]) => f)
    expect(bad, 'use <StatCard> (components/StatCard.tsx)').toEqual([])
  })

  it("every button and every hover highlight has the same corner, --cm-corner-button (owner, 2026-12-20)", () => {
    expect(css).toMatch(/--cm-corner-button:\s*8px;/)
    // the last rule of the styles, so nothing written above it can give a button another corner
    const last = css.slice(css.lastIndexOf(".mantine-Button-root,"))
    expect(last).toMatch(/^\.mantine-Button-root,\n\.mantine-ActionIcon-root,[^{]*\{\n  border-radius: var\(--cm-corner-button\) !important;/)
    expect(last.slice(last.indexOf("}") + 1)).not.toMatch(/\.mantine-(Button|ActionIcon)-root[^{]*\{[^}]*border-radius/)
    for (const sel of [".mantine-Menu-item", ".mantine-Combobox-option", ".mantine-NavLink-root"])
      expect(last.slice(0, last.indexOf("{")), `${sel} must be in the last rule`).toContain(sel)
    // the highlights of rows, table rows and tabs
    for (const sel of [".rows > button::before", ".mantine-Tabs-tab::before"])
      expect(css).toMatch(new RegExp(sel.replace(/[.>()]/g, (c) => "\\" + c) + " \\{[^}]*border-radius: var\\(--cm-corner-button\\);"))
    expect(css.match(/border-(start|end)-(start|end)-radius: var\(--cm-corner-button\)/g)?.length).toBe(4)
    // deeper inside a card (9-13px from its edge) the nested rule gives half the card corner, 6 (owner: no exceptions)
    expect(css).toMatch(/\.sidenav \.sidenav-new,\n\.sidenav \.sidenav-link,\n\.sale-tile \{\n  border-radius: var\(--cm-corner-small\) !important;/)
    // highlights that reach a card's edge sit 1px border + 3px inside it: 12 - 4 = 8, so both corners share one centre (nested rule)
    expect(css).toMatch(/\.rows > button::before \{\n  inset: 3px;/)
    expect(css.match(/inset-inline-(start|end): 3px;/g)?.length).toBeGreaterThanOrEqual(2)
    // and no screen gives a button its own corner
    const bad = screens.flatMap(([f, src]) =>
      [...src.matchAll(/<(Button|ActionIcon)\b[^>]*\bradius=/g)].map((m) => `${f}: <${m[1]} radius=...>`))
    expect(bad, "drop the radius: every button uses --cm-corner-button").toEqual([])
  })

  it("a visit-detail pop-up uses the shared pieces (PickList, NoteBox) and never opens a second box (owner chose A, 2026-12-20)", () => {
    const bad = screens.flatMap(([f, src]) =>
      [...src.matchAll(/<DetailChip\b[\s\S]*?<\/DetailChip>/g)]
        .filter((m) => /<(Autocomplete|Select|MultiSelect|DateInput|Textarea|TextInput)\b/.test(m[0]))
        .map((m) => `${f}: ${m[0].slice(0, 60)}`))
    expect(bad, "use PickList (quick picks + a field for something new) or NoteBox from components/DetailChip.tsx").toEqual([])
  })

  it('field labels keep their space above the field', () => {
    expect(css).toMatch(/\.mantine-InputWrapper-label \{\n  line-height: 1\.2;\n  margin-bottom: 8px;/)
  })
})
