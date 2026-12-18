import { describe, expect, it } from 'vitest'
import { readFileSync } from 'fs'
import { CHANGELOG, CHANGELOG_FILES, byVersion } from '../src/renderer/src/changelog'

// Settings > About shows these: one file per version in src/renderer/src/changelog/.
describe('changelog', () => {
  it('has one file per version, named after it', () => {
    expect(CHANGELOG_FILES.length).toBeGreaterThan(0)
    for (const [file, r] of CHANGELOG_FILES) expect(file).toBe(`./${r.version}.ts`)
    const versions = CHANGELOG.map((r) => r.version)
    expect(new Set(versions).size).toBe(versions.length)
  })

  it('every version says what changed in English and Arabic, with a date', () => {
    for (const r of CHANGELOG) {
      expect(r.version, r.version).toMatch(/^\d+\.\d+\.\d+$/)
      expect(r.date, r.version).toMatch(/^\d{4}-\d{2}-\d{2}$/)
      expect(r.en.length, r.version).toBeGreaterThan(0)
      expect(r.ar.length, r.version).toBeGreaterThan(0)
      for (const line of [...r.en, ...r.ar]) expect(line.trim(), r.version).not.toBe('')
    }
  })

  it('is newest first, and the app version has its entry', () => {
    expect(byVersion('2.0.0', '1.10.0')).toBeLessThan(0)
    expect(byVersion('1.10.0', '1.9.0')).toBeLessThan(0)
    expect(CHANGELOG.map((r) => r.version)).toEqual([...CHANGELOG.map((r) => r.version)].sort(byVersion))
    const app = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version
    expect(CHANGELOG[0].version).toBe(app)
  })
})
