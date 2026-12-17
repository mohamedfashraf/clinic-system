import logo from '@shared/logo.json'

/** The app's logo (the letter ayn) on its tile: white on black, black on white in dark mode (styles.css, .logo). */
export function Logo({ size = 56 }: { size?: number }): JSX.Element {
  return (
    <svg className="logo" width={size} height={size} viewBox="-72 -72 400 400" aria-hidden>
      <path d={logo.path} />
    </svg>
  )
}
