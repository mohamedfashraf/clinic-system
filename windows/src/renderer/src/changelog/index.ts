/**
 * What changed in each version, shown in Settings > About (newest first).
 * One file per version in this folder (`2.0.0.ts`, ...): every release adds its own file, in both languages,
 * in words the clinic understands (no technical details). They are gathered and sorted here by version.
 */
export interface Release {
  version: string
  date: string
  en: string[]
  ar: string[]
}

const files = import.meta.glob<Release>(['./*.ts', '!./index.ts'], { eager: true, import: 'default' })

/** Newer first: 2.0.0 before 1.10.0 before 1.9.0. */
export const byVersion = (a: string, b: string): number => {
  const x = a.split('.').map(Number)
  const y = b.split('.').map(Number)
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return y[i] - x[i]
  return 0
}

export const CHANGELOG: Release[] = Object.values(files).sort((a, b) => byVersion(a.version, b.version))

/** File name of each entry, for the test that checks it matches the version inside. */
export const CHANGELOG_FILES: [string, Release][] = Object.entries(files)
