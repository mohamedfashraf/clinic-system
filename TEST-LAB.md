# Test lab (Windows laptop, iPad and iPhone simulators)

The test lab shows the app as a Windows laptop, an iPad and an iPhone on this PC, with example data.
The iPad and iPhone are simulator windows: the device is drawn (body, camera, clock, signal, Wi‑Fi, battery, home bar)
and the app's real screens run inside it, on the same engine the iPad app runs.

## Start

Run these in the `windows` folder:

| Command | Opens |
|---|---|
| `npm run lab:ipad` | an iPad |
| `npm run lab:iphone` | an iPhone |
| `npm run lab:windows` | the desktop app |
| `npm run lab:all` | all three |
| `npm run lab` | a small panel with a button for each device |

Add one of these after the command:

- `-- live`: every saved change to the screens shows at once (example: `npm run lab:ipad -- live`).
- `-- quick`: skip the build and use the screens of the last build.
- `-- en`: start fresh example data in English (Arabic is the default).

Log in as `doctor` / `secret123`.

## Use

- **Move** a device: drag its body or the bar above it.
- **Turn** it: ↻ in the bar above the device (upright ↔ sideways).
- **Close** it: ✕. The lab stops when every device is closed (or when the panel is closed).
- **Type:** tap a field and the on-screen keyboard slides up. The globe switches Arabic/English, `123` shows numbers
  and symbols, and number fields get the number pad. The PC's keyboard works too.
- **Dark mode:** the clock and the home bar follow the app's colours, like on a real iPhone.

## Example data

Everything lives in `windows/.lab-data/` (ignored by git). Your real clinic data is never touched.
For fresh example data, delete that folder or press "Start again" in the panel.

## Files

| File | What it does |
|---|---|
| `windows/scripts/lab.mjs` | Starts everything: builds the screens, the iPhone engine with example data, the panel, the devices |
| `windows/scripts/lab-sim/main.cjs` | The simulator app: the panel window and one window per device |
| `windows/scripts/lab-sim/device.html` | Draws the device (body, camera, status bar, home bar) with the app inside |
| `windows/scripts/lab-sim/keyboard.js` | The on-screen keyboard |
| `windows/scripts/lab-sim/preload.cjs` | Connects the app inside the device to the iPhone engine, the keyboard and the clock area |

## Good to know

- The devices use their own profile folder (`.lab-data/sim-profile`), never the real app's.
- A change to the engine (`windows/src/main`) needs the lab started again. `-- live` only covers the screens.
- This is close to an iPhone, not an exact copy. Before a release the real checks still run: `ios/engine/preview.mjs`
  and the app on a real iPad.
