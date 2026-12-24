// "Brancher mes appareils": the guided set-up of the devices of this computer, four steps, one big
// button each. A step gets its green tick when its test passed (the person saw the ticket come out,
// the drawer open, the scanner's code appear) and says in plain words what to do when it did not.
// The choices start from what the seller planned in the invitation (hri.devices.preset), when there is one.
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Barcode, Check, ChevronDown, CreditCard, Inbox, Monitor, Printer, Usb } from 'lucide-react'
import { rpc } from '../../../lib/api'
import { kickDrawer, printTestTicket } from '../../../lib/devices/print'
import { PROFILES, profilePrefs } from '../../../lib/devices/profiles'
import { loadPreset, loadSetup, saveSetup, useDevicePrefs, type DevicePrefs, type SetupState, type SetupStep } from '../../../lib/devices/prefs'
import { chooseSerialPrinter, chooseUsbPrinter, deviceSupport, DeviceError } from '../../../lib/devices/transport'
import { useI18n } from '../../../lib/i18n'
import { scanProbe, validEan, type ProbeResult } from '../../../lib/scanner'
import { useSession } from '../../../lib/session'
import { Badge, Button, Note, cx, useToast } from '../../../ui/kit'
import { deviceSentence, usePaperWords } from '../../till/deviceText'
import { WindowsPrinters } from './WindowsPrinters'

const STEPS: SetupStep[] = ['printer', 'drawer', 'scanner', 'card']
const PRESET_APPLIED = 'hri.devices.preset_applied'

type Put = (patch: Partial<DevicePrefs>) => void

export default function DevicesWizard() {
  const { t } = useI18n()
  const toast = useToast()
  const [prefs, save] = useDevicePrefs()
  const put: Put = (patch) => { if (!save(patch)) toast(t('devices.not_saved'), 'bad') }
  const preset = useMemo(loadPreset, [])
  const [setup, setSetup] = useState<SetupState>(() => {
    const first = loadSetup()
    // The seller's plan, once: a device he noted as absent starts as "not here".
    if (preset && Object.keys(first).length === 0) {
      for (const k of ['drawer', 'scanner', 'card'] as const) if (preset[k] === false) first[k] = 'skipped'
    }
    return first
  })
  useEffect(() => {
    let applied = false
    try { applied = localStorage.getItem(PRESET_APPLIED) === '1' } catch { /* storage off */ }
    if (!preset || applied) return
    const patch: Partial<DevicePrefs> = {}
    if (preset.printer?.width) patch.paper = preset.printer.width
    if (preset.printer?.link === 'browser') patch.printer = 'system'
    if (preset.drawer === false) patch.drawer = false
    if (Object.keys(patch).length) save(patch)
    saveSetup(setup)
    try { localStorage.setItem(PRESET_APPLIED, '1') } catch { /* storage off */ }
    // Once, when the set-up is first shown.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const [open, setOpen] = useState<SetupStep | null>(() => STEPS.find((k) => !loadSetup()[k] && !(preset && preset[k as 'drawer'] === false)) ?? null)
  const mark = (step: SetupStep, state: 'done' | 'skipped' | null, stay = false) => {
    setSetup((cur) => {
      const next = { ...cur }
      if (state) next[step] = state
      else delete next[step]
      saveSetup(next)
      if (state && !stay) setOpen(STEPS.find((k) => k !== step && !next[k]) ?? null)
      return next
    })
  }
  const onward = (step: SetupStep) => setOpen(STEPS.find((k) => k !== step && !setup[k]) ?? null)
  // Devices plugged into this computer: the card terminal never is, and the Windows print window needs none.
  const ready = STEPS.filter((k) => setup[k] === 'done' && k !== 'card' && !(k === 'printer' && prefs.printer === 'system')).length
  const step = (k: SetupStep, icon: ReactNode, body: ReactNode) => (
    <StepBox key={k} id={k} icon={icon} n={STEPS.indexOf(k) + 1} state={setup[k]} open={open === k} onToggle={() => setOpen(open === k ? null : k)}>{body}</StepBox>
  )
  return (
    <section aria-labelledby="devx-title" data-testid="devices-wizard" className="rounded-card border-2 border-brand/30 bg-brand-tint/40 p-4 sm:p-5">
      <h2 id="devx-title" className="text-[18px] font-extrabold text-ink">{t('devx.title')}</h2>
      <p className="mb-3 text-[13.5px] text-body">{t('devx.sub')}</p>
      {preset && <div className="mb-3"><Note tone="brand">{t('devx.preset_used')}</Note></div>}
      <div className="space-y-2">
        {step('printer', <Printer className="h-5 w-5" />, <PrinterStep prefs={prefs} put={put} preset={preset?.printer?.link ?? null} done={(ok) => mark('printer', ok ? 'done' : null)} />)}
        {step('drawer', <Inbox className="h-5 w-5" />, <DrawerStep prefs={prefs} put={put} mark={(v) => mark('drawer', v)} />)}
        {step('scanner', <Barcode className="h-5 w-5" />, <ScannerStep mark={(v, stay) => mark('scanner', v, stay)} onward={() => onward('scanner')} />)}
        {step('card', <CreditCard className="h-5 w-5" />, <CardStep mark={(v) => mark('card', v)} />)}
      </div>
      <Summary setup={setup} prefs={prefs} ready={ready} />
    </section>
  )
}

function StepBox({ id, icon, n, state, open, onToggle, children }: { id: SetupStep; icon: ReactNode; n: number; state?: 'done' | 'skipped'; open: boolean; onToggle: () => void; children: ReactNode }) {
  const { t } = useI18n()
  return (
    <div className="rounded-btn border border-line bg-white" data-step={id}>
      <button type="button" aria-expanded={open} onClick={onToggle} className="flex w-full items-center gap-3 px-3 py-3 text-start">
        <span className={cx('flex h-9 w-9 shrink-0 items-center justify-center rounded-full', state === 'done' ? 'bg-ok text-white' : 'bg-brand-tint text-brand')}>
          {state === 'done' ? <Check className="h-5 w-5" aria-label={t('devx.ready')} /> : icon}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[15px] font-extrabold text-ink">{n}. {t(`devx.step_${id}`)}</span>
          <span className="block text-[12.5px] text-body">{state === 'done' ? t('devx.ready') : state === 'skipped' ? t('devx.not_here') : t(`devx.step_${id}_sub`)}</span>
        </span>
        <ChevronDown className={cx('h-4 w-4 shrink-0 text-mute transition', open && 'rotate-180')} />
      </button>
      {open && <div className="space-y-3 border-t border-line px-3 py-3">{children}</div>}
    </div>
  )
}

/** A big button, the step's one main act. */
function Big({ children, ...rest }: Parameters<typeof Button>[0]) {
  return <Button size="lg" className="w-full sm:w-auto" {...rest}>{children}</Button>
}

/** A yes-or-no question after a test, with the two answers as buttons. */
function Ask({ question, yes, no, onYes, onNo }: { question: string; yes: string; no: string; onYes: () => void; onNo: () => void }) {
  return (
    <div className="rounded-btn border border-brand/30 bg-white p-3">
      <p className="mb-2 text-[14px] font-bold text-ink">{question}</p>
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" icon={<Check className="h-4 w-4" />} onClick={onYes}>{yes}</Button>
        <Button variant="secondary" onClick={onNo}>{no}</Button>
      </div>
    </div>
  )
}

// ───────── 1. The printer ─────────
function PrinterStep({ prefs, put, preset, done }: { prefs: DevicePrefs; put: Put; preset: 'usb' | 'serial' | 'browser' | null; done: (ok: boolean) => void }) {
  const { t } = useI18n()
  const s = useSession()
  const words = usePaperWords()
  const support = deviceSupport()
  const [busy, setBusy] = useState<'connect' | 'test' | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [missed, setMissed] = useState(false)          // the USB list was closed with nothing picked
  const [name, setName] = useState<string | null>(null)
  const [asked, setAsked] = useState(false)
  const [failed, setFailed] = useState(false)
  const way = prefs.printer === 'system' ? 'system' : (prefs.printer === 'usb' && prefs.usbVendor !== null) || prefs.printer === 'serial' || (prefs.printer === 'spool' && !!prefs.spoolName) ? 'direct' : null

  const connect = async (kind: 'usb' | 'serial') => {
    setBusy('connect'); setProblem(null); setAsked(false); setFailed(false)
    try {
      if (kind === 'usb') {
        const d = await chooseUsbPrinter()
        put({ printer: 'usb', usbVendor: d.vendorId, usbProduct: d.productId })
        setName(d.name)
      } else {
        await chooseSerialPrinter()
        put({ printer: 'serial' })
        setName(t('devices.serial_port'))
      }
      setMissed(false)
    } catch (e) {
      if (kind === 'usb' && e instanceof DeviceError && e.fault === 'not_chosen' && support.serial) setMissed(true)
      else setProblem(deviceSentence(e, t))
    } finally { setBusy(null) }
  }
  const test = async () => {
    setBusy('test'); setProblem(null); setFailed(false)
    try { await printTestTicket(s.m.org_name, words, prefs); setAsked(true) } catch (e) { setProblem(deviceSentence(e, t)) } finally { setBusy(null) }
  }
  const direct = support.usb || support.serial
  return (
    <>
      <div>
        <p className="mb-1.5 text-[13px] font-bold text-ink">{t('devx.paper_width')}</p>
        <div className="flex gap-2">
          {([80, 58] as const).map((w) => (
            <button key={w} type="button" aria-pressed={prefs.paper === w} onClick={() => put(prefs.paper === w ? {} : { paper: w, profile: null })}
              className={cx('min-w-[96px] rounded-btn border-2 px-4 py-2.5 text-[15px] font-extrabold', prefs.paper === w ? 'border-brand bg-brand-tint text-brand' : 'border-line bg-white text-ink')}>
              <span dir="ltr">{w} mm</span>
            </button>
          ))}
        </div>
      </div>
      <label className="block">
        <span className="mb-1.5 block text-[13px] font-bold text-ink">{t('devx.usual')}</span>
        <select className="input w-full sm:w-auto" aria-label={t('devx.usual')} value={prefs.profile ?? ''}
          onChange={(e) => { const p = profilePrefs(e.target.value); if (p) put(p) }}>
          <option value="" disabled>{t('devx.usual_pick')}</option>
          {PROFILES.map((p) => <option key={p.id} value={p.id}>{p.name ?? t('devx.usual_generic', { width: p.paper })}</option>)}
        </select>
        <span className="mt-1 block text-[12.5px] text-body">{t('devx.usual_hint')}</span>
      </label>
      {support.spool && (
        <WindowsPrinters chosen={prefs.printer === 'spool' ? prefs.spoolName : null}
          onPick={(n) => { put({ printer: 'spool', spoolName: n }); setName(null); setProblem(null); setMissed(false); setAsked(false); setFailed(false) }} />
      )}
      {support.spool && <p className="text-[13px] font-bold text-ink">{t('desk.other_ways')}</p>}
      <div className="flex flex-wrap items-center gap-2">
        {direct && (
          <Big icon={<Usb className="h-5 w-5" />} variant={preset === 'browser' || support.spool ? 'secondary' : 'primary'} busy={busy === 'connect'}
            onClick={() => connect(support.usb ? 'usb' : 'serial')}>{t('devx.connect')}</Big>
        )}
        <Big icon={<Monitor className="h-5 w-5" />} variant={support.spool || (direct && preset !== 'browser') ? 'secondary' : 'primary'}
          onClick={() => { put({ printer: 'system' }); setName(null); setProblem(null); setMissed(false); setAsked(false) }}>{t(support.spool ? 'devices.via_system' : 'devx.use_windows')}</Big>
      </div>
      {!direct && <Note tone="warn">{t('devx.no_direct_browser')}</Note>}
      {missed && (
        <div className="rounded-btn border border-line p-3">
          <p className="mb-2 text-[13.5px] text-body">{t('devx.not_in_list')}</p>
          <Button variant="soft" busy={busy === 'connect'} onClick={() => connect('serial')}>{t('devx.try_serial')}</Button>
        </div>
      )}
      {way && (
        <p className="text-[13.5px] font-bold text-ink" data-testid="printer-way">
          {way === 'system' ? t('devx.way_windows') : t('devx.way_direct', { name: name ?? (prefs.printer === 'spool' ? prefs.spoolName ?? '' : prefs.printer === 'serial' ? t('devices.serial_port') : t('devices.usb_printer')) })}
        </p>
      )}
      {way && <Big icon={<Printer className="h-5 w-5" />} variant="primary" busy={busy === 'test'} onClick={test}>{t('devx.print_test')}</Big>}
      {problem && <Note tone="warn">{problem}</Note>}
      {asked && !failed && <Ask question={t('devx.test_came_out')} yes={t('devx.yes_good')} no={t('devx.no')} onYes={() => { setAsked(false); done(true) }} onNo={() => { setFailed(true); done(false) }} />}
      {failed && (
        <div className="rounded-btn border border-warn/40 p-3 text-[13.5px] text-body">
          <p className="mb-1 font-bold text-ink">{t('devx.what_to_check')}</p>
          <ul className="list-disc space-y-1 ps-5">
            <li>{t('devx.hint_nothing')}</li>
            <li>{t('devx.hint_accents')}</li>
            <li>{t('devx.hint_width')}</li>
            <li>{t(support.spool ? 'desk.hint_queue' : 'devx.hint_windows')}</li>
          </ul>
        </div>
      )}
    </>
  )
}

// ───────── 2. The cash drawer ─────────
function DrawerStep({ prefs, put, mark }: { prefs: DevicePrefs; put: Put; mark: (v: 'done' | 'skipped' | null) => void }) {
  const { t } = useI18n()
  const s = useSession()
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [asked, setAsked] = useState(false)
  const [misses, setMisses] = useState(0)
  const direct = prefs.printer !== 'system'
  const viaWindows = deviceSupport().spool
  const kick = async (pin: 0 | 1) => {
    setBusy(true); setProblem(null); setAsked(false)
    const next = { ...prefs, drawer: true, drawerPin: pin }
    put({ drawer: true, drawerPin: pin })
    try {
      await kickDrawer(next)
      // A drawer opened with nothing sold leaves a line in the journal.
      if (s.register) await rpc('open_drawer', { p_org: s.org, p_register: s.register.id, p_reason: 'test' }).catch(() => undefined)
      setAsked(true)
    } catch (e) { setProblem(deviceSentence(e, t)) } finally { setBusy(false) }
  }
  const other: 0 | 1 = prefs.drawerPin === 0 ? 1 : 0
  return (
    <>
      <p className="text-[13.5px] text-body">{t('devx.drawer_how')}</p>
      {!direct ? <Note tone="warn">{t(viaWindows ? 'desk.drawer_needs' : 'devices.drawer_needs_direct')}</Note> : (
        <Big icon={<Inbox className="h-5 w-5" />} busy={busy} onClick={() => kick(prefs.drawerPin)}>{t('devices.open_drawer')}</Big>
      )}
      {problem && <Note tone="warn">{problem}</Note>}
      {asked && <Ask question={t('devx.drawer_opened_q')} yes={t('devx.yes_opened')} no={t('devx.no')} onYes={() => { setAsked(false); mark('done') }} onNo={() => { setAsked(false); setMisses((n) => n + 1) }} />}
      {misses > 0 && direct && (
        <div className="rounded-btn border border-warn/40 p-3 text-[13.5px] text-body">
          <p className="mb-2">{misses === 1 ? t('devx.drawer_try_pin') : t('devx.drawer_cable')}</p>
          <Button variant="soft" busy={busy} onClick={() => kick(other)}>{t('devx.other_pin', { pin: other === 0 ? 2 : 5 })}</Button>
        </div>
      )}
      <Button variant="ghost" onClick={() => { put({ drawer: false }); mark('skipped') }}>{t('devx.no_drawer')}</Button>
    </>
  )
}

// ───────── 3. The barcode scanner ─────────
function ScannerStep({ mark, onward }: { mark: (v: 'done' | 'skipped' | null, stay?: boolean) => void; onward: () => void }) {
  const { t } = useI18n()
  const [read, setRead] = useState<ProbeResult | null>(null)
  const markRef = useRef(mark)
  markRef.current = mark
  useEffect(() => {
    const probe = scanProbe()
    const now = () => (globalThis.performance?.now?.() ?? Date.now())
    const seen = (r: ProbeResult | null) => {
      if (!r) return
      setRead(r)
      // The tick comes at once; the step stays open so the code read (and any advice) can be seen.
      if (r.end !== 'none') markRef.current('done', true)
    }
    const onKey = (e: KeyboardEvent) => {
      if (probe.trailer(e.key, now(), e.ctrlKey)) { e.preventDefault(); e.stopPropagation(); return }
      if (e.ctrlKey || e.metaKey || e.altKey) return
      if ((e.target as HTMLElement | null)?.closest?.('[data-scan="own"]')) return
      const r = probe.key(e.key, now())
      if (r) e.preventDefault()
      seen(r)
    }
    const timer = setInterval(() => seen(probe.idle(now())), 150)
    window.addEventListener('keydown', onKey, true)
    return () => { window.removeEventListener('keydown', onKey, true); clearInterval(timer) }
  }, [])
  const ean = read && /^(\d{8}|\d{12}|\d{13})$/.test(read.code) ? validEan(read.code) : null
  return (
    <>
      <div className="flex items-center gap-3 rounded-btn border-2 border-dashed border-brand/40 bg-white px-4 py-5" role="status">
        <Barcode className="h-8 w-8 shrink-0 text-brand" />
        <p className="text-[16px] font-extrabold text-ink">{t('devx.scan_now')}</p>
      </div>
      {read && (
        <dl className="grid gap-2 rounded-btn border border-line bg-white p-3 text-[14px] sm:grid-cols-2" data-testid="scan-result">
          <div><dt className="text-[11px] font-bold uppercase tracking-wider text-mute">{t('devices.code_read')}</dt><dd className="num font-extrabold text-ink" dir="ltr">{read.code}</dd></div>
          <div><dt className="text-[11px] font-bold uppercase tracking-wider text-mute">{t('devx.enter_key')}</dt><dd>
            {read.end === 'enter' ? <Badge tone="ok">{t('devx.enter_yes')}</Badge> : read.end === 'tab' ? <Badge tone="ok">{t('devx.enter_tab')}</Badge> : <Badge tone="warn">{t('devx.enter_no')}</Badge>}
          </dd></div>
          {ean !== null && <div className="sm:col-span-2 text-[13px] text-body">{ean ? t('devices.check_ok') : t('devices.check_bad')}</div>}
        </dl>
      )}
      {read?.end === 'none' && <Note tone="warn">{t('devx.enter_fix')}</Note>}
      {read?.layout && <Note tone="warn">{t(`devx.layout_${read.layout}`)}</Note>}
      {read && read.end !== 'none' && <Big icon={<Check className="h-5 w-5" />} onClick={onward}>{t('devx.next')}</Big>}
      <p className="text-[12.5px] text-body">{t('devx.scan_nothing')}</p>
      <Button variant="ghost" onClick={() => mark('skipped')}>{t('devx.no_scanner')}</Button>
    </>
  )
}

// ───────── 4. The card terminal ─────────
function CardStep({ mark }: { mark: (v: 'done' | 'skipped' | null) => void }) {
  const { t } = useI18n()
  return (
    <>
      <p className="text-[13.5px] font-bold text-ink">{t('devx.card_nothing')}</p>
      <ol className="list-decimal space-y-1 ps-5 text-[13.5px] text-body">
        <li>{t('devices.terminal_step1')}</li>
        <li>{t('devices.terminal_step2')}</li>
        <li>{t('devices.terminal_step3')}</li>
      </ol>
      <div className="flex flex-wrap gap-2">
        <Big icon={<Check className="h-5 w-5" />} onClick={() => mark('done')}>{t('devx.card_understood')}</Big>
        <Button variant="ghost" onClick={() => mark('skipped')}>{t('devx.no_card')}</Button>
      </div>
    </>
  )
}

// ───────── What is ready ─────────
function Summary({ setup, prefs, ready }: { setup: SetupState; prefs: DevicePrefs; ready: number }) {
  const { t } = useI18n()
  const line = (k: SetupStep) => setup[k] === 'done' ? t(`devx.sum_${k}_ok`, { width: prefs.paper }) : setup[k] === 'skipped' ? t(`devx.sum_${k}_none`) : t('devx.sum_todo')
  const finished = STEPS.every((k) => setup[k])
  return (
    <div className="mt-3 rounded-btn border border-line bg-white p-3" data-testid="devices-summary">
      <p className="mb-1.5 text-[14px] font-extrabold text-ink">{finished ? t('devx.sum_finished') : t('devx.sum_title')} · {ready > 0 ? t('devx.ready_count', { n: ready }) : t('devx.direct_none')}</p>
      {prefs.printer === 'system' && <p className="mb-1.5 text-[13px] text-body" data-system-print="">{t('devx.sum_system_print')}</p>}
      <ul className="space-y-1 text-[13.5px]">
        {STEPS.map((k) => (
          <li key={k} className="flex items-start gap-2">
            <span className={cx('mt-0.5 inline-block h-2.5 w-2.5 shrink-0 rounded-full', setup[k] === 'done' ? 'bg-ok' : setup[k] === 'skipped' ? 'bg-line' : 'bg-warn')} />
            <span><b className="text-ink">{t(`devx.step_${k}`)}</b> · <span className="text-body">{line(k)}</span></span>
          </li>
        ))}
      </ul>
    </div>
  )
}
