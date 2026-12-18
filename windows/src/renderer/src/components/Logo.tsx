import logo from '@shared/logo.json'

/** The app's mark (a C around a cross) in the text colour, without the app-icon tile: the tile is only for the desktop and home-screen icon. */
export function Logo({ size = 32 }: { size?: number }): JSX.Element {
  return (
    <svg className="logo" width={size} height={size} viewBox="0 0 256 256" aria-hidden>
      <path d={logo.path} />
    </svg>
  )
}
