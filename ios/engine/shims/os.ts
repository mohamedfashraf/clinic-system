// Node's `os` on iOS.
import { N } from '../native'

export const tmpdir = (): string => N().paths().tmp
export const homedir = (): string => N().paths().home
export const hostname = (): string => N().device().name
export const platform = (): string => 'ios'
export const type = (): string => 'iOS'
export const arch = (): string => 'arm64'
export const release = (): string => N().device().system
export const totalmem = (): number => N().device().memory
export const freemem = (): number => 0
export const uptime = (): number => N().device().uptime
export const cpus = (): { model: string; speed: number }[] => Array.from({ length: N().device().cpus }, () => ({ model: N().device().model, speed: 0 }))
export const EOL = '\n'

export default { tmpdir, homedir, hostname, platform, type, arch, release, totalmem, freemem, uptime, cpus, EOL }
