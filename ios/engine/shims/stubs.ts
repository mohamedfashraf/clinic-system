// Libraries that only make sense on Windows.

/** electron-updater: never used (app.isPackaged is false on iOS; SideStore installs updates, see src/main/updater-ios.ts). */
export const autoUpdater = {
  setFeedURL: (): void => undefined,
  on: (): void => undefined,
  checkForUpdates: async (): Promise<null> => null,
  downloadUpdate: async (): Promise<void> => undefined,
  quitAndInstall: (): void => undefined,
  autoDownload: false,
  autoInstallOnAppQuit: false
}

/** nodemailer: not on iPhone/iPad yet. A receipt email made here stays in this device's queue and is shown as waiting. */
const noEmail = async (): Promise<never> => {
  throw new Error('Email can only be sent from the Windows app for now')
}
export function createTransport(): { sendMail: typeof noEmail; verify: typeof noEmail; close: () => void } {
  return { sendMail: noEmail, verify: noEmail, close: () => undefined }
}
export default { autoUpdater, createTransport }
