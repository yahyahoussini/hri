// Settings › Devices: what is plugged into THIS computer. The receipt printer (the system's print
// dialog, or an ESC/POS printer driven directly over USB or a serial port), the cash drawer behind
// it, the barcode scanner and the bank's card terminal. The choices stay in this browser: another
// computer of the shop keeps its own. Anything that touches a device fails with one clear sentence.
import { useEffect, useState, type ReactNode } from 'react'
import { Barcode, CreditCard, Inbox, MonitorDown, PlayCircle, Printer } from 'lucide-react'
import { rpc } from '../../lib/api'
import { kickDrawer, printTestPage, printsDirectly } from '../../lib/devices/print'
import { useDevicePrefs, type DevicePrefs, type PrinterKind } from '../../lib/devices/prefs'
import { desktop, type DesktopInfo } from '../../lib/desktop'
import { chooseSerialPrinter, chooseUsbPrinter, deviceSupport } from '../../lib/devices/transport'
import { useI18n } from '../../lib/i18n'
import { cleanCode, useScanner, validEan } from '../../lib/scanner'
import { useSession } from '../../lib/session'
import { CameraButton } from '../../ui/CameraScan'
import { Badge, Button, Card, Field, Note, Seg, Toggle, cx, useToast } from '../../ui/kit'
import { deviceSentence, usePaperWords } from '../till/deviceText'
import DevicesWizard from './devices/Wizard'
import { WindowsPrinters } from './devices/WindowsPrinters'

const BAUDS = [9600, 19200, 38400, 57600, 115200]
const hex = (n: number) => n.toString(16).padStart(4, '0')

export default function DevicesSettings() {
  const { t } = useI18n()
  const toast = useToast()
  const [prefs, save] = useDevicePrefs()
  const put = (patch: Partial<DevicePrefs>) => { if (!save(patch)) toast(t('devices.not_saved'), 'bad') }
  return (
    <div className="space-y-4">
      <Note tone="brand">{t('devices.this_computer')}</Note>
      <DesktopCard />
      <DevicesWizard />
      <h2 className="pt-2 text-[15px] font-extrabold text-ink">{t('devx.details')}</h2>
      <PrinterCard prefs={prefs} put={put} />
      <DrawerCard prefs={prefs} put={put} />
      <ScannerCard prefs={prefs} put={put} />
      <CardTerminal prefs={prefs} put={put} />
      <HelpVideos prefs={prefs} put={put} />
    </div>
  )
}

function Section({ icon, title, sub, children }: { icon: ReactNode; title: string; sub: string; children: ReactNode }) {
  return (
    <Card className="p-4 sm:p-5">
      <div className="mb-3 flex items-start gap-3">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-brand-tint text-brand">{icon}</span>
        <div className="min-w-0">
          <h2 className="text-[16px] font-extrabold text-ink">{title}</h2>
          <p className="text-[13px] text-body">{sub}</p>
        </div>
      </div>
      {children}
    </Card>
  )
}

function Row({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line py-3">
      <div className="min-w-0">
        <div className="text-[14px] font-bold text-ink">{label}</div>
        {hint && <div className="text-[12.5px] text-body">{hint}</div>}
      </div>
      <div className="flex flex-wrap items-center gap-2">{children}</div>
    </div>
  )
}

type Put = (patch: Partial<DevicePrefs>) => void

/** Shown only in the desktop program: its version, starting with Windows, the full screen, where the data is. */
function DesktopCard() {
  const { t } = useI18n()
  const toast = useToast()
  const [info, setInfo] = useState<DesktopInfo | null>(null)
  useEffect(() => { let live = true; desktop()?.info().then((i) => { if (live) setInfo(i) }).catch(() => undefined); return () => { live = false } }, [])
  if (!info) return null
  const set = async (patch: { autoStart?: boolean; fullScreen?: boolean }) => {
    try {
      const next = await desktop()!.set(patch)
      setInfo(next)
      if (Object.entries(patch).some(([k, v]) => next[k as 'autoStart'] !== v)) toast(t('desk.failed'), 'bad')
    } catch { toast(t('desk.failed'), 'bad') }
  }
  return (
    <div data-desktop="">
      <Section icon={<MonitorDown className="h-4 w-4" />} title={t('desk.title')} sub={t('desk.sub')}>
        <Row label={t('desk.version')}><span className="num font-bold text-ink" dir="ltr">{info.version}</span></Row>
        {info.canAutoStart && (
          <Row label={t('desk.auto_start')} hint={t('desk.auto_start_hint')}><Toggle on={info.autoStart} label={t('desk.auto_start')} onChange={(v) => set({ autoStart: v })} /></Row>
        )}
        <Row label={t('desk.full_screen')} hint={t('desk.full_screen_hint')}><Toggle on={info.fullScreen} label={t('desk.full_screen')} onChange={(v) => set({ fullScreen: v })} /></Row>
        <Row label={t('desk.data')} hint={t('desk.data_hint')}><span className="break-all text-[12.5px] text-body" dir="ltr">{info.dataFolder}</span></Row>
      </Section>
    </div>
  )
}

function PrinterCard({ prefs, put }: { prefs: DevicePrefs; put: Put }) {
  const { t } = useI18n()
  const s = useSession()
  const toast = useToast()
  const words = usePaperWords()
  const support = deviceSupport()
  const [busy, setBusy] = useState(false)
  const attempt = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true)
    try { await fn(); toast(ok) } catch (e) { toast(deviceSentence(e, t), 'bad') } finally { setBusy(false) }
  }
  const chooseUsb = () => attempt(async () => {
    const d = await chooseUsbPrinter()
    put({ usbVendor: d.vendorId, usbProduct: d.productId })
  }, t('devices.chosen'))
  const missing = prefs.printer === 'usb' && !support.usb ? 'no_usb' : prefs.printer === 'serial' && !support.serial ? 'no_serial' : prefs.printer === 'spool' && !support.spool ? 'no_spool' : null
  return (
    <Section icon={<Printer className="h-4 w-4" />} title={t('devices.printer')} sub={t('devices.printer_sub')}>
      <div className="space-y-3 pb-1">
        <Seg<PrinterKind> value={prefs.printer} onChange={(v) => put({ printer: v })}
          options={[...(support.spool || prefs.printer === 'spool' ? [{ value: 'spool' as const, label: t('desk.via_spool') }] : []), { value: 'system', label: t('devices.via_system') }, { value: 'usb', label: t('devices.via_usb') }, { value: 'serial', label: t('devices.via_serial') }]} />
        <p className="text-[13px] text-body">{prefs.printer === 'system' ? t('devices.system_hint') : prefs.printer === 'spool' ? t('desk.spool_hint') : t('devices.direct_hint')}</p>
        {missing && <Note tone="warn">{t(`device.err.${missing}`)}</Note>}
      </div>
      {prefs.printer === 'spool' && support.spool && <div className="border-t border-line py-3"><WindowsPrinters chosen={prefs.spoolName} onPick={(name) => put({ spoolName: name })} /></div>}
      {prefs.printer === 'usb' && (
        <Row label={t('devices.usb_printer')} hint={prefs.usbVendor !== null && prefs.usbProduct !== null ? `USB ${hex(prefs.usbVendor)}:${hex(prefs.usbProduct)}` : t('devices.none_chosen')}>
          <Button size="sm" variant="soft" busy={busy} disabled={!support.usb} onClick={chooseUsb}>{t('devices.choose')}</Button>
        </Row>
      )}
      {prefs.printer === 'serial' && (
        <Row label={t('devices.serial_port')} hint={t('devices.serial_hint')}>
          <select className="input w-auto" aria-label={t('devices.baud')} value={String(prefs.baud)} onChange={(e) => put({ baud: Number(e.target.value) })}>
            {BAUDS.map((b) => <option key={b} value={String(b)}>{b}</option>)}
          </select>
          <Button size="sm" variant="soft" busy={busy} disabled={!support.serial} onClick={() => attempt(chooseSerialPrinter, t('devices.chosen'))}>{t('devices.choose')}</Button>
        </Row>
      )}
      <Row label={t('devices.paper')} hint={t('devices.paper_hint')}>
        <Seg<'80' | '58'> value={String(prefs.paper) as '80' | '58'} onChange={(v) => put({ paper: Number(v) as 80 | 58 })} options={[{ value: '80', label: '80 mm' }, { value: '58', label: '58 mm' }]} />
      </Row>
      <Row label={t('devices.copies')} hint={t('devices.copies_hint')}>
        <Seg<'1' | '2' | '3'> value={String(prefs.copies) as '1' | '2' | '3'} onChange={(v) => put({ copies: Number(v) })} options={[{ value: '1', label: '1' }, { value: '2', label: '2' }, { value: '3', label: '3' }]} />
      </Row>
      <Row label={t('devices.auto_print')} hint={t('devices.auto_print_hint')}>
        <Toggle on={prefs.autoPrint} label={t('devices.auto_print')} onChange={(v) => put({ autoPrint: v })} />
      </Row>
      <Row label={t('devices.test_page')} hint={t('devices.test_page_hint')}>
        <Button size="sm" variant="secondary" icon={<Printer className="h-4 w-4" />} busy={busy}
          onClick={() => attempt(() => printTestPage(s.m.org_name, words, prefs), t('devices.test_sent'))}>{t('devices.print_test')}</Button>
      </Row>
      {/* What the system's dialog prints for the test page; on screen, the width of the roll. */}
      <div className={cx('print-area mx-auto mt-2 rounded-btn border border-dashed border-ink/30 bg-white p-3 text-center text-ink', prefs.paper === 58 ? 'paper-58 max-w-[230px] text-[12px]' : 'max-w-[300px] text-[13px]')}>
        <div className="font-extrabold">{s.m.org_name}</div>
        <div>{t('devices.test_line')}</div>
        <div dir="ltr">Français · العربية · English</div>
        <div className="my-1 border-t border-dashed border-ink/30" />
        <div className="flex justify-between"><span>{t('devices.paper')}</span><span className="num" dir="ltr">{prefs.paper} mm</span></div>
      </div>
    </Section>
  )
}

function DrawerCard({ prefs, put }: { prefs: DevicePrefs; put: Put }) {
  const { t } = useI18n()
  const s = useSession()
  const toast = useToast()
  const [busy, setBusy] = useState(false)
  const direct = printsDirectly(prefs)
  const viaWindows = deviceSupport().spool
  const test = async () => {
    setBusy(true)
    try {
      await kickDrawer(prefs)
      // A drawer opened with nothing sold leaves a line in the journal.
      if (s.register) await rpc('open_drawer', { p_org: s.org, p_register: s.register.id, p_reason: 'test' }).catch(() => undefined)
      toast(t('devices.drawer_opened'))
    } catch (e) { toast(deviceSentence(e, t), 'bad') } finally { setBusy(false) }
  }
  return (
    <Section icon={<Inbox className="h-4 w-4" />} title={t('devices.drawer')} sub={t('devices.drawer_sub')}>
      {!direct && <Note tone="warn">{t(viaWindows ? 'desk.drawer_needs' : 'devices.drawer_needs_direct')}</Note>}
      <Row label={t('devices.drawer_here')} hint={t('devices.drawer_here_hint')}>
        <Toggle on={prefs.drawer} disabled={!direct} label={t('devices.drawer_here')} onChange={(v) => put({ drawer: v })} />
      </Row>
      {prefs.drawer && (
        <Row label={t('devices.drawer_pin')} hint={t('devices.drawer_pin_hint')}>
          <Seg<'0' | '1'> value={String(prefs.drawerPin) as '0' | '1'} onChange={(v) => put({ drawerPin: Number(v) as 0 | 1 })} options={[{ value: '0', label: t('devices.pin2') }, { value: '1', label: t('devices.pin5') }]} />
        </Row>
      )}
      <Row label={t('devices.drawer_test')} hint={t('devices.drawer_test_hint')}>
        <Button size="sm" variant="secondary" icon={<Inbox className="h-4 w-4" />} busy={busy} onClick={test}>{t('devices.open_drawer')}</Button>
      </Row>
    </Section>
  )
}

function ScannerCard({ prefs, put }: { prefs: DevicePrefs; put: Put }) {
  const { t, nm } = useI18n()
  const s = useSession()
  const [typed, setTyped] = useState('')
  const [read, setRead] = useState<{ code: string; product: string | null; looked: boolean } | null>(null)
  const look = async (raw: string) => {
    const code = cleanCode(raw)
    if (!code) return
    setRead({ code, product: null, looked: false })
    let product: string | null = null
    try {
      const found: any[] = await rpc('list_products', { p_org: s.org, p_search: code })
      for (const p of found) {
        if ((p.barcodes ?? []).includes(code)) { product = nm(p); break }
        const pack = (p.packagings ?? []).find((k: any) => k.barcode === code)
        if (pack) { product = `${nm(p)} · ${nm({ name: pack.label, name_ar: pack.label_ar })}`; break }
      }
    } catch { product = null }
    setRead({ code, product, looked: true })
  }
  useScanner((code) => { setTyped(''); look(code) })
  const ean = read ? (/^(\d{8}|\d{12}|\d{13})$/.test(read.code) ? (validEan(read.code) ? 'ok' : 'bad') : 'other') : null
  return (
    <Section icon={<Barcode className="h-4 w-4" />} title={t('devices.scanner')} sub={t('devices.scanner_sub')}>
      <div className="mb-3 space-y-2">
        <Row label={t('cam.pref')} hint={t('cam.pref_hint')}>
          <CameraButton />
          <Toggle on={prefs.cameraScan} label={t('cam.pref')} onChange={(v) => put({ cameraScan: v })} />
        </Row>
      </div>
      <Field label={t('devices.scan_here')} hint={t('devices.scan_hint')}>
        <input className="input num" dir="ltr" data-scan="own" value={typed} onChange={(e) => setTyped(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); look(typed); setTyped('') } }} />
      </Field>
      {read && (
        <dl className="mt-3 grid gap-2 rounded-btn border border-line p-3 text-[14px] sm:grid-cols-3">
          <div><dt className="text-[11px] font-bold uppercase tracking-wider text-mute">{t('devices.code_read')}</dt><dd className="num font-extrabold text-ink" dir="ltr">{read.code}</dd></div>
          <div><dt className="text-[11px] font-bold uppercase tracking-wider text-mute">{t('devices.check_digit')}</dt><dd>
            {ean === 'ok' ? <Badge tone="ok">{t('devices.check_ok')}</Badge> : ean === 'bad' ? <Badge tone="bad">{t('devices.check_bad')}</Badge> : <Badge>{t('devices.check_none')}</Badge>}
          </dd></div>
          <div><dt className="text-[11px] font-bold uppercase tracking-wider text-mute">{t('devices.matches')}</dt><dd className="font-bold text-ink">
            {!read.looked ? '…' : read.product ?? <span className="text-warn">{t('devices.no_product')}</span>}
          </dd></div>
        </dl>
      )}
    </Section>
  )
}

function CardTerminal({ prefs, put }: { prefs: DevicePrefs; put: Put }) {
  const { t } = useI18n()
  return (
    <Section icon={<CreditCard className="h-4 w-4" />} title={t('devices.terminal')} sub={t('devices.terminal_sub')}>
      <ol className="mb-2 list-decimal space-y-1 ps-5 text-[13.5px] text-body">
        <li>{t('devices.terminal_step1')}</li>
        <li>{t('devices.terminal_step2')}</li>
        <li>{t('devices.terminal_step3')}</li>
      </ol>
      <Row label={t('devices.ref_required')} hint={t('devices.ref_required_hint')}>
        <Toggle on={prefs.cardRefRequired} label={t('devices.ref_required')} onChange={(v) => put({ cardRefRequired: v })} />
      </Row>
    </Section>
  )
}

/** The help buttons of every screen (ui/Help.tsx): shown by default, hidden on a computer where nobody needs them. */
function HelpVideos({ prefs, put }: { prefs: DevicePrefs; put: Put }) {
  const { t } = useI18n()
  return (
    <Section icon={<PlayCircle className="h-4 w-4" />} title={t('help.pref_title')} sub={t('help.pref_sub')}>
      <Row label={t('help.pref_show')} hint={t('help.pref_show_hint')}>
        <Toggle on={prefs.helpVideos} label={t('help.pref_show')} onChange={(v) => put({ helpVideos: v })} />
      </Row>
    </Section>
  )
}
