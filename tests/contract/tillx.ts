// Fixed lists of codes for the till's devices and extras.
export const families: Record<string, string[]> = {
  // DeviceFault in src/lib/devices/transport.ts
  'device.err.': ['no_usb', 'no_serial', 'not_chosen', 'not_found', 'busy', 'no_endpoint', 'failed', 'no_canvas', 'no_direct', 'no_drawer', 'no_spool'],
}
