// "Reçu de règlement": the paper a customer gets for a payment on their debt. Its own number, the date,
// the shop, the customer, the amount, how it was paid (with the cheque's or effet's details), the balance
// before and after, and the tickets it cleared. It prints like a ticket (on the receipt printer, or through
// the browser), goes to the customer by WhatsApp in their own language, and can be printed again later.
import { MessageCircle, Printer } from 'lucide-react'
import { rpc } from '../../lib/api'
import { buildJob } from '../../lib/devices/escpos'
import { useDevicePrefs, type DevicePrefs } from '../../lib/devices/prefs'
import { drawRows, type PaperRow, type PaperWords } from '../../lib/devices/ticketPaper'
import { DeviceError, deviceSupport, sendSerial, sendSpool, sendUsb } from '../../lib/devices/transport'
import { systemPrint } from '../../lib/devices/print'
import { waLink } from '../reports/text'
import { linkButton } from '../reports/Send'
import { useI18n } from '../../lib/i18n'
import { useSession } from '../../lib/session'
import { Badge, Button, Modal, Refused, Spinner, cx, useLoad, useToast } from '../../ui/kit'
import { PrintCopy } from '../charges/shared'
import { deviceSentence, usePaperWords } from '../till/deviceText'
import { hasPhone, msgLang, payHow, receiptText } from './text'

export interface Shop { name: string; address: string | null; city: string | null; phone: string | null; ice: string | null }

/** The shop's identity, as its settings give it. */
export function useShop(): Shop {
  const s = useSession()
  return { name: s.m.org_name, address: s.m.settings.address, city: s.m.city, phone: s.m.settings.phone, ice: s.m.settings.ice }
}

/** The receipt's lines for a receipt printer, top to bottom (the same content as on screen). */
export function receiptRows(r: any, shop: Shop, w: PaperWords): PaperRow[] {
  const colon = w.lang === 'fr' ? ' : ' : ': '
  const rows: PaperRow[] = []
  const text = (s: string | null | undefined, size: 's' | 'm' | 'l' = 'm', bold = false, align: 'center' | 'start' = 'center') => { if (s) rows.push({ kind: 'text', text: s, align, size, bold }) }
  const pair = (left: string, right: string, size: 's' | 'm' | 'l' = 'm', bold = false) => rows.push({ kind: 'pair', left, right, size, bold })
  text(shop.name, 'l', true)
  text(shop.address, 's')
  text([shop.city, shop.phone].filter(Boolean).join(' · '), 's')
  if (shop.ice) text(`ICE ${shop.ice}`, 's')
  rows.push({ kind: 'rule' })
  text(w.t('acct.receipt_title'), 'm', true)
  pair(r.receipt_code, w.date(r.created_at, true), 'm', true)
  text(`${w.t('ticket.customer')}${colon}${r.customer.name}`, 'm', true, 'start')
  if (r.status === 'bounced') text(`*** ${w.t('acct.receipt_bounced')} ***`, 'm', true)
  rows.push({ kind: 'rule' })
  pair(w.t('acct.received'), w.money(r.amount), 'l', true)
  text(payHow(w.lang as 'fr', r), 's', false, 'start')
  rows.push({ kind: 'rule' })
  pair(w.t('acct.balance_before'), w.money(r.balance_before))
  pair(w.t('acct.balance_after'), w.money(r.balance_after), 'm', true)
  if (r.cleared?.length) {
    rows.push({ kind: 'rule' })
    text(w.t('customers.cleared'), 's', true, 'start')
    for (const a of r.cleared) pair(a.ticket_code ?? w.t('customers.old_book'), w.money(a.amount, false), 's')
  }
  rows.push({ kind: 'gap' })
  text(`${w.t('acct.received_by')}${colon}${r.received_by_name ?? '—'}`, 's')
  text(w.t('acct.receipt_thanks'), 's')
  return rows
}

/** Prints the receipt the way this computer is set up: straight to the receipt printer, or through the browser. */
export async function printReceipt(r: any, shop: Shop, w: PaperWords, prefs: DevicePrefs): Promise<void> {
  if (prefs.printer === 'system') return systemPrint()
  const can = deviceSupport()
  if (prefs.printer === 'usb' && !can.usb) throw new DeviceError('no_usb')
  if (prefs.printer === 'serial' && !can.serial) throw new DeviceError('no_serial')
  if (prefs.printer === 'spool' && !can.spool) throw new DeviceError('no_spool')
  const bytes = buildJob({ raster: drawRows(receiptRows(r, shop, w), prefs.paper, w.dir), copies: 1, cut: true })
  if (prefs.printer === 'usb') return sendUsb(bytes, { vendorId: prefs.usbVendor, productId: prefs.usbProduct })
  if (prefs.printer === 'spool') return sendSpool(bytes, prefs.spoolName)
  return sendSerial(bytes, prefs.baud)
}

/** The receipt on screen (and, inside a PrintCopy, on paper). */
export function ReceiptView({ r, shop, paper = 80 }: { r: any; shop: Shop; paper?: 80 | 58 }) {
  const { t, money, date, lang, dir } = useI18n()
  const colon = lang === 'fr' ? ' : ' : ': '
  const Row = ({ k, v, strong }: { k: string; v: string; strong?: boolean }) => (
    <div className={cx('flex items-baseline justify-between gap-3', strong && 'font-bold')}><dt>{k}</dt><dd className="num whitespace-nowrap">{v}</dd></div>
  )
  return (
    <div dir={dir} data-receipt className={cx(paper === 58 && 'paper-58', 'mx-auto w-full rounded-btn border border-dashed border-ink/30 bg-white p-4 text-ink', paper === 58 ? 'max-w-[280px] text-[12px]' : 'max-w-[360px] text-[13px]')}>
      <div className="text-center">
        <div className="text-[17px] font-extrabold tracking-tight">{shop.name}</div>
        {shop.address && <div className="text-body">{shop.address}</div>}
        <div className="text-body">{[shop.city, shop.phone].filter(Boolean).join(' · ')}</div>
        {shop.ice && <div className="text-[12px] text-body">ICE <span dir="ltr">{shop.ice}</span></div>}
      </div>
      <div className="my-3 border-t border-dashed border-ink/30" />
      <div className="text-center text-[14px] font-extrabold uppercase tracking-wide">{t('acct.receipt_title')}</div>
      <div className="mt-1 flex items-center justify-between">
        <span className="num font-bold" dir="ltr">{r.receipt_code}</span>
        <span className="num text-body">{date(r.created_at, true)}</span>
      </div>
      <div className="mt-1 font-bold">{t('ticket.customer')}{colon}{r.customer.name}</div>
      {r.status === 'bounced' && <div className="mt-2 text-center"><Badge tone="bad">{t('acct.receipt_bounced')}</Badge></div>}
      <div className="my-3 border-t border-dashed border-ink/30" />
      <dl className="space-y-1">
        <div className="flex items-baseline justify-between gap-3 text-[17px] font-extrabold"><dt>{t('acct.received')}</dt><dd className="num whitespace-nowrap">{money(r.amount)}</dd></div>
        <div className="text-body">{payHow(lang, r)}</div>
      </dl>
      <div className="my-3 border-t border-dashed border-ink/30" />
      <dl className="space-y-1">
        <Row k={t('acct.balance_before')} v={money(r.balance_before)} />
        <Row k={t('acct.balance_after')} v={money(r.balance_after)} strong />
      </dl>
      {r.cleared?.length > 0 && <>
        <div className="my-3 border-t border-dashed border-ink/30" />
        <div className="mb-1 text-[12px] font-bold">{t('customers.cleared')}</div>
        <dl className="space-y-0.5 text-[12.5px]">
          {r.cleared.map((a: any, i: number) => <Row key={i} k={a.ticket_code ?? t('customers.old_book')} v={money(a.amount, false)} />)}
        </dl>
      </>}
      <div className="mt-3 text-center text-[12px] text-body">{t('acct.received_by')}{colon}{r.received_by_name ?? '—'}</div>
      <div className="text-center text-[12px] text-body">{t('acct.receipt_thanks')}</div>
    </div>
  )
}

/** Print and WhatsApp for a receipt. */
export function ReceiptActions({ r }: { r: any }) {
  const { t } = useI18n()
  const s = useSession()
  const shop = useShop()
  const words = usePaperWords()
  const [prefs] = useDevicePrefs()
  const toast = useToast()
  const lang = msgLang(r.customer.lang, s.m.settings.default_lang)
  return (
    <>
      {hasPhone(r.customer.phone)
        ? <a href={waLink(r.customer.phone, receiptText(lang, shop.name, r))} target="_blank" rel="noopener noreferrer" className={`${linkButton} bg-brand-tint text-brand hover:bg-brand-lav/60`}>
            <MessageCircle className="h-4 w-4" />{t('acct.send_wa')}
          </a>
        : <span className="text-[12px] text-mute">{t('acct.no_phone')}</span>}
      <Button variant="secondary" icon={<Printer className="h-4 w-4" />} onClick={() => printReceipt(r, shop, words, prefs).catch((e) => toast(deviceSentence(e, t), 'bad'))}>{t('acct.print_receipt')}</Button>
    </>
  )
}

/** A receipt printed again from the account's history. */
export function ReceiptModal({ paymentId, onClose }: { paymentId: string; onClose: () => void }) {
  const { t } = useI18n()
  const s = useSession()
  const shop = useShop()
  const [prefs] = useDevicePrefs()
  const r = useLoad(() => rpc('payment_receipt', { p_org: s.org, p_payment: paymentId }), [paymentId])
  return (
    <Modal title={t('acct.receipt_title')} sub={r.data?.receipt_code} onClose={onClose} footer={r.data && <ReceiptActions r={r.data} />}>
      {r.error ? <Refused error={r.error} /> : !r.data ? <Spinner /> : <>
        <ReceiptView r={r.data} shop={shop} paper={prefs.paper} />
        <PrintCopy><ReceiptView r={r.data} shop={shop} paper={prefs.paper} /></PrintCopy>
      </>}
    </Modal>
  )
}
