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
      const m = line.match(/border-radius:\s*([^;]+);/)
      if (!m || /var\(--/.test(m[1]) || m[1].trim() === '50%' || m[1].trim() === '0') return
      if (!allowed.some((a) => selector.includes(a))) bad.push(`styles.css:${i + 1} ${selector.trim()} ${m[1]}`)
    })
    expect(bad, 'use var(--cm-corner), var(--cm-corner-small) or var(--mantine-radius-sm)').toEqual([])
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

  it('field labels keep their space above the field', () => {
    expect(css).toMatch(/\.mantine-InputWrapper-label \{\n  line-height: 1\.2;\n  margin-bottom: 8px;/)
  })
})
