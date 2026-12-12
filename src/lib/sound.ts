// Short sounds of the till, made by the browser itself (no file to load, so they work without internet):
// a clear beep when a scanned article is added, a low double tone when a code is unknown, two rising
// notes when a sale is saved. A caissier who looks at the customer hears what the till did.
// Switched on or off on each computer (hri.device.sound); silent where the browser has no sound.

type Kind = 'ok' | 'bad' | 'done'

let ctx: AudioContext | null = null
function audio(): AudioContext | null {
  try {
    const A: typeof AudioContext | undefined = (globalThis as any).AudioContext ?? (globalThis as any).webkitAudioContext
    if (!A) return null
    ctx ??= new A()
    if (ctx.state === 'suspended') void ctx.resume().catch(() => {})
    return ctx
  } catch { return null }
}

/** One note: frequency in Hz, start and length in seconds. */
function note(a: AudioContext, hz: number, at: number, len: number, type: OscillatorType, loud: number) {
  const o = a.createOscillator()
  const g = a.createGain()
  o.type = type
  o.frequency.value = hz
  const t0 = a.currentTime + at
  g.gain.setValueAtTime(0.0001, t0)
  g.gain.exponentialRampToValueAtTime(loud, t0 + 0.008)
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + len)
  o.connect(g)
  g.connect(a.destination)
  o.start(t0)
  o.stop(t0 + len + 0.02)
}

/** Plays a till sound when `on` is true. Never throws: a till without sound keeps selling. */
export function beep(kind: Kind, on = true): void {
  if (!on) return
  const a = audio()
  if (!a) return
  try {
    if (kind === 'ok') note(a, 1320, 0, 0.07, 'square', 0.05)
    else if (kind === 'bad') { note(a, 220, 0, 0.16, 'sawtooth', 0.07); note(a, 196, 0.19, 0.22, 'sawtooth', 0.07) }
    else { note(a, 880, 0, 0.09, 'sine', 0.09); note(a, 1320, 0.1, 0.14, 'sine', 0.09) }
  } catch { /* no sound on this computer */ }
}
