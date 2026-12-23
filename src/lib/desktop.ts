// The desktop program (desktop/, HRI installed on Windows) opens this very same program in a window of its own and
// offers it four things a browser cannot do: Windows' printers, a ticket sent straight to one of them, starting with
// the computer, and the full screen kept from one day to the next. In a browser, desktop() is null and nothing changes.
export interface DesktopInfo {
  version: string
  platform: string
  canAutoStart: boolean
  autoStart: boolean
  fullScreen: boolean
  /** The folder of this computer that holds the shop's data. */
  dataFolder: string
}
export interface DesktopDoors {
  info(): Promise<DesktopInfo>
  printers(): Promise<Array<{ name: string; label: string }>>
  /** null when Windows took the ticket, else what went wrong, in the words of lib/devices/transport.ts. */
  printRaw(name: string, bytes: Uint8Array): Promise<string | null>
  set(patch: { autoStart?: boolean; fullScreen?: boolean }): Promise<DesktopInfo>
}

export function desktop(): DesktopDoors | null {
  const d = (globalThis as { hriDesktop?: Partial<DesktopDoors> }).hriDesktop
  return d && typeof d.info === 'function' && typeof d.printers === 'function' && typeof d.printRaw === 'function' && typeof d.set === 'function' ? d as DesktopDoors : null
}
