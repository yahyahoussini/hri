// The camera used as a scanner. Two parts:
//   CameraButton  the button a screen shows where it takes scans (nothing on a device with no camera, or when
//                 switched off in Réglages › Appareils);
//   CameraPanel   one small window, over everything, that shows what the camera sees and stays open from one
//                 article to the next. It is not a dialog: the ticket stays in sight and in use beside it.
// What it reads goes to the screen that listens to the scanner (useScanner), exactly as a hand scanner's code would.
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { Flashlight, FlashlightOff, LoaderCircle, ScanBarcode, SwitchCamera, X } from 'lucide-react'
import { CameraError, cameraTools, hasCamera, scanGate, type CameraProblem } from '../lib/camera'
import { useDevicePrefs } from '../lib/devices/prefs'
import { useI18n } from '../lib/i18n'
import { scanListeners, sendScan, useScanListeners } from '../lib/scanner'
import { Button, cx } from './kit'

// ───────── Open or closed: one camera for the whole program ─────────
let isOpen = false
const watchers = new Set<() => void>()
const setOpen = (v: boolean) => { if (isOpen !== v) { isOpen = v; for (const w of [...watchers]) w() } }
const watch = (w: () => void) => { watchers.add(w); return () => { watchers.delete(w) } }
export const useCameraOpen = () => useSyncExternalStore(watch, () => isOpen, () => false)

const CHOSEN = 'hri.device.camera_id'
const recallCamera = () => { try { return localStorage.getItem(CHOSEN) } catch { return null } }
const keepCamera = (id: string) => { try { localStorage.setItem(CHOSEN, id) } catch { /* asked again next time */ } }

/** Pictures read per second: a code is caught at once, and an old computer still has time for the rest. */
const EVERY_MS = 110
/** With nothing read for this long the camera goes off by itself. */
const IDLE_MS = 180_000

export function CameraButton({ className, label }: { className?: string; label?: boolean }) {
  const { t } = useI18n()
  const [prefs] = useDevicePrefs()
  const open = useCameraOpen()
  const [has, setHas] = useState(false)
  useEffect(() => {
    let on = true
    const look = () => { void hasCamera().then((v) => { if (on) setHas(v) }) }
    look()
    const media = globalThis.navigator?.mediaDevices
    media?.addEventListener?.('devicechange', look)               // a webcam plugged in while the program runs
    return () => { on = false; media?.removeEventListener?.('devicechange', look) }
  }, [])
  if (!has || !prefs.cameraScan) return null
  const text = t(open ? 'cam.stop' : 'cam.start')
  return (
    <button type="button" data-camera-button="" aria-pressed={open} aria-label={text} title={text} onClick={() => setOpen(!open)}
      className={cx('no-print inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-btn border px-2.5 py-1.5 text-[13px] font-bold transition',
        open ? 'border-brand bg-brand text-white' : 'border-brand-lav bg-brand-tint text-brand hover:bg-brand-lav/60', className)}>
      <ScanBarcode className="h-4 w-4" aria-hidden />{label && text}
    </button>
  )
}

/** Mounted once beside the screens; shows the camera while it is open. */
export function CameraPanel() {
  const open = useCameraOpen()
  const { mounted } = useScanListeners()
  // Gone to a screen that takes no scan, or signed out: the camera never stays on behind it.
  useEffect(() => {
    if (!open || mounted) return
    const timer = setTimeout(() => { if (!scanListeners().mounted) setOpen(false) }, 400)
    return () => clearTimeout(timer)
  }, [open, mounted])
  useEffect(() => () => setOpen(false), [])
  return open ? <Live onClose={() => setOpen(false)} /> : null
}

function Live({ onClose }: { onClose: () => void }) {
  const { t, dir } = useI18n()
  const { enabled } = useScanListeners()
  const video = useRef<HTMLVideoElement>(null)
  const stream = useRef<MediaStream | null>(null)
  const [cam, setCam] = useState<string | null>(recallCamera)
  const [cams, setCams] = useState<Array<{ id: string; label: string }>>([])
  const [state, setState] = useState<'starting' | 'live' | CameraProblem>('starting')
  const [torch, setTorch] = useState<boolean | null>(null)        // null: this camera has no light
  const [read, setRead] = useState<{ code: string; n: number } | null>(null)
  const [tries, setTries] = useState(0)
  const close = useRef(onClose)
  close.current = onClose

  useEffect(() => {
    let on = true
    let timer: ReturnType<typeof setTimeout> | undefined
    const gate = scanGate()
    let lastRead = Date.now()
    setState('starting'); setTorch(null)
    ;(async () => {
      try {
        const [s, reader] = await Promise.all([
          cameraTools.open(cam).then((x) => { if (on) stream.current = x; else x.getTracks().forEach((k) => k.stop()); return x }),
          cameraTools.reader(),
        ])
        if (!on) return
        const v = video.current
        if (v) { v.srcObject = s; void Promise.resolve(v.play()).catch(() => { /* shows once the page is touched */ }) }
        const track = s.getVideoTracks()[0]
        const can = (track?.getCapabilities?.() ?? {}) as { torch?: boolean }
        setTorch(can.torch ? false : null)
        setState('live')
        void cameraTools.list().then((l) => { if (on) setCams(l) })
        const look = async () => {
          if (!on) return
          const now = Date.now()
          if (now - lastRead > IDLE_MS) { close.current(); return }
          // While a payment or another window owns the keyboard, no screen takes a scan: the picture is not read.
          if (video.current && scanListeners().enabled) {
            try {
              const code = gate.frame(await reader(video.current), Date.now())
              if (on && code && sendScan(code)) {
                lastRead = Date.now()
                setRead((r) => ({ code, n: (r?.n ?? 0) + 1 }))
                try { globalThis.navigator?.vibrate?.(40) } catch { /* no buzzer */ }
              }
            } catch { /* one unreadable picture: the next one comes */ }
          }
          if (on) timer = setTimeout(look, EVERY_MS)
        }
        void look()
      } catch (e) {
        stream.current?.getTracks().forEach((k) => k.stop())
        stream.current = null
        if (on) setState(e instanceof CameraError ? e.problem : 'none')
      }
    })()
    return () => {
      on = false
      clearTimeout(timer)
      stream.current?.getTracks().forEach((k) => k.stop())
      stream.current = null
    }
  }, [cam, tries])

  // Another application in front, or the screen locked: the camera goes off.
  useEffect(() => {
    const hide = () => { if (document.visibilityState === 'hidden') close.current() }
    document.addEventListener('visibilitychange', hide)
    return () => document.removeEventListener('visibilitychange', hide)
  }, [])

  const light = async () => {
    const track = stream.current?.getVideoTracks()[0]
    try { await track?.applyConstraints({ advanced: [{ torch: !torch } as MediaTrackConstraintSet] }); setTorch(!torch) } catch { setTorch(null) }
  }
  const nextCamera = () => {
    const now = stream.current?.getVideoTracks()[0]?.getSettings?.().deviceId ?? cam
    const i = cams.findIndex((c) => c.id === now)
    const next = cams[(i + 1) % cams.length]
    if (next?.id) { keepCamera(next.id); setCam(next.id) }
  }
  const failed = state !== 'live' && state !== 'starting'
  const small = 'rounded-full bg-ink/60 p-2 text-white hover:bg-ink/80'
  // Over the foot of the menu on a computer, across the top on a phone: never over the button that saves or pays.
  return createPortal(
    <section aria-label={t('cam.title')} dir={dir} data-camera-panel={state}
      className="no-print fixed inset-x-3 top-3 z-[45] overflow-hidden rounded-card border-2 border-brand bg-ink shadow-pop sm:inset-x-auto sm:bottom-2 sm:start-2 sm:top-auto sm:w-[236px]">
      {failed ? (
        <div className="space-y-3 bg-white p-4">
          <p role="alert" className="text-[14px] font-semibold text-ink">{t(`cam.err_${state}`)}</p>
          <div className="flex justify-end gap-2">
            <Button size="sm" variant="ghost" onClick={onClose}>{t('cam.stop')}</Button>
            <Button size="sm" onClick={() => setTries((n) => n + 1)}>{t('cam.retry')}</Button>
          </div>
        </div>
      ) : (
        <div className="relative h-44 sm:h-40">
          <video ref={video} playsInline muted className="h-full w-full object-cover" />
          {/* Where to hold the code. */}
          <div aria-hidden className={cx('pointer-events-none absolute inset-x-6 top-1/2 h-16 -translate-y-1/2 rounded-btn border-2', enabled ? 'border-white/80' : 'border-white/30')} />
          {state === 'starting' && <div className="absolute inset-0 flex items-center justify-center text-white"><LoaderCircle className="h-6 w-6 animate-spin" /></div>}
          <div className="absolute end-2 top-2 flex gap-1.5">
            {torch !== null && <button type="button" aria-pressed={torch} aria-label={t('cam.light')} title={t('cam.light')} onClick={light} className={small}>{torch ? <FlashlightOff className="h-4 w-4" /> : <Flashlight className="h-4 w-4" />}</button>}
            {cams.length > 1 && <button type="button" aria-label={t('cam.other')} title={t('cam.other')} onClick={nextCamera} className={small}><SwitchCamera className="h-4 w-4" /></button>}
            <button type="button" aria-label={t('cam.stop')} title={t('cam.stop')} onClick={onClose} className={small}><X className="h-4 w-4" /></button>
          </div>
          <div role="status" className="absolute inset-x-0 bottom-0 bg-ink/65 px-3 py-1.5 text-center text-[12.5px] font-bold text-white">
            {!enabled ? t('cam.paused') : read ? <span key={read.n} data-camera-read={read.code}>{t('cam.read')} <span className="num" dir="ltr">{read.code}</span></span> : t('cam.hold')}
          </div>
        </div>
      )}
    </section>,
    document.body,
  )
}
