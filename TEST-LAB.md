 

# Test lab (Windows laptop, iPad and iPhone simulators)

The test lab shows the app as a Windows laptop, an iPad and an iPhone on this PC, with example data.
The iPad and iPhone are simulator windows: the device is drawn (body, camera, clock, signal, Wi‑Fi, battery, home bar)
and the app's real screens run inside it, on the same engine the iPad app runs.

## Start

One command, in the `windows` folder:

```
npm run lab
```

It opens the iPad Air 11-inch, sideways like the clinic's iPad. Everything else is one switch away: the name above the
device is a list (Windows laptop, iPad Air 11-inch, iPad Pro 13-inch, iPhone 17, iPhone 17 Pro Max), and the laptop has
the same bar on top of its window (switch, dark/light, close). Picking one turns the device into it; nothing to start again.

Live: every saved change shows at once, in the app's screens and in the simulator itself (keyboard, frame).

Add one of these after `npm run lab --` when needed:

- `iphone`, `windows`, `ipad` (upright), `ipad-13`, `iphone-max` or `all`: start on that device instead.
- `built`: use the built screens instead of live ones (builds first; add `quick` to use the last build).
- `en`: start fresh example data in English (Arabic is the default).
- `panel`: the old small window with a button per device.

Each device logs you in straight away as the example doctor. To see the login screen, log out in the app; then log in
as `doctor` / `secret123`.

## Use

- **Move** a device: drag its body or the bar above it.
- **Switch device**: the name in the bar above the device is a list: the Windows laptop, iPad 11-inch / 13-inch,
  iPhone 17 / Pro Max. On the laptop the same bar sits on top of the window.
- **Dark or light**: the ◐ button in the bar.
- **Turn** it: ↻ in the bar (upright ↔ sideways).
- **Real size** (the ruler in the bar, on by default): the device is as big as the real one in your hand, measured from
  your screen's own size. Click it to fit the screen instead; the lab remembers the choice. A device bigger than the screen
  is shown as big as fits.
- **Close** it: ✕. The lab stops when the last device is closed.
- **Type:** tap a field and the on-screen keyboard slides up, iOS 27 style (see-through glass, keys sliding up, a
  pop-up over the key you press on iPhone). The globe switches Arabic/English, `123` shows numbers and symbols,
  number fields get the number pad on iPhone, and the 13-inch iPad has the number row, tab and caps lock like the real one.
  The keys run on [simple-keyboard](https://github.com/hodgef/simple-keyboard) (MIT, lab only, not in the app).
  The PC's keyboard works too.
- **Dark mode:** the clock and the home bar follow the app's colours, like on a real iPhone.

## Example data

Everything lives in `windows/.lab-data/` (ignored by git). Your real clinic data is never touched.
For fresh example data, delete that folder or press "Start again" in the panel.

**Sync:** the lab starts its own sync service on this PC (from `relay/`, its data in `windows/.lab-data/relay`). The iPad/iPhone
clinic is the first laptop with sync on, and the Windows laptop joins it with an invitation, so they share one clinic: a
change on one shows on the other within a second, and the sync button, "Sync now" and Settings > Laptops all work. It never
talks to the real sync service. The relay needs `npm install` in `relay/` once.

## Files

| File                                    | What it does                                                                                       |
| --------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `windows/scripts/lab.mjs`             | Starts everything: builds the screens, the iPhone engine with example data, the panel, the devices |
| `windows/scripts/lab-sim/main.cjs`    | The simulator app: the panel window and one window per device                                      |
| `windows/scripts/lab-sim/device.html` | Draws the device (body, camera, status bar, home bar) with the app inside                          |
| `windows/scripts/lab-sim/keyboard.js` | The on-screen keyboard (layouts and iOS 27 look, on simple-keyboard)                               |
| `windows/scripts/lab-sim/preload.cjs` | Connects the app inside the device to the iPhone engine, the keyboard and the clock area           |

## Good to know

- The devices use their own profile folder (`.lab-data/sim-profile`), never the real app's.
- A change to the engine (`windows/src/main`) needs the lab started again. Live covers the screens and the simulator files.
- Text uses the PC's fonts: an iPhone/iPad uses Apple's own (SF Pro, SF Arabic), so letters look a little different there.
- This is close to an iPhone, not an exact copy. Before a release the real checks still run: `ios/engine/preview.mjs`
  and the app on a real iPad.
