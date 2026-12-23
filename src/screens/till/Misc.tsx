// A product the shop has not entered yet, with the customer waiting:
//  · "Article divers": a line with a name, a price and a quantity, sold with no stock movement and the
//    shop's default VAT. It shows as "Divers" on the ticket and in the day's closing figures, so the owner
//    can tidy up later. Who may: the right sales.misc_line (anybody else is asked a manager's code at the sale).
//  · An unknown code: sell it as "divers" now (the code stays on the line), create the product right here
//    (for those who manage products), or cancel. Nobody leaves the till.
import { useRef, useState } from 'react'
import { PackagePlus, Tag } from 'lucide-react'
import { rpc } from '../../lib/api'
import { translate, useI18n } from '../../lib/i18n'
import { useSession } from '../../lib/session'
import { Button, Field, Modal, Note, useAction } from '../../ui/kit'
import { useKeys } from './keys'
import { Keycap } from './PayModal'

export interface Misc { name: string; price: number; vat: number; code?: string | null }

const num = (s: string) => Number(s.replace(',', '.').replace(/\s/g, ''))

/** The name a "divers" line carries on the ticket: "Divers", or "Divers · Bougies". */
export function miscLabel(name: string, divers: string): string {
  const n = name.trim()
  return !n || n.toLowerCase() === divers.toLowerCase() ? divers : `${divers} · ${n}`
}

/**
 * A "divers" line's name shown in the till's own language: the word "Divers" the line was given when it was
 * entered (in whatever language the till was then) is put in today's language; the shop's own words stay.
 */
export function miscShown(name: string, divers: string): string {
  for (const l of ['fr', 'ar', 'en'] as const) {
    const w = translate(l, 'till.misc')
    if (!w) continue
    if (name === w) return divers
    if (name.startsWith(`${w} · `)) return `${divers} · ${name.slice(w.length + 3)}`
  }
  return name
}

/** Name, price and quantity of an article "divers". */
export function MiscDialog({ code, onClose, onOk }: { code?: string | null; onClose: () => void; onOk: (m: Misc, qty: number) => void }) {
  const { t, money } = useI18n()
  const s = useSession()
  const root = useRef<HTMLDivElement>(null)
  const divers = t('till.misc')
  const [name, setName] = useState('')
  const [price, setPrice] = useState('')
  const [qty, setQty] = useState('1')
  const subject = s.m.settings.vat_subject !== false
  const vat = subject ? Number(s.m.settings.default_vat_rate ?? 20) : 0
  const p = Math.round(num(price) * 100) / 100
  const q = Math.round(num(qty) * 1000) / 1000
  const ok = p > 0 && p < 1e7 && q > 0 && q < 1e5
  const confirm = () => { if (ok) onOk({ name: miscLabel(name, divers), price: p, vat, code: code ?? null }, q) }
  useKeys({ Enter: confirm }, { inside: root })
  return (
    <Modal title={t('till.misc_title')} sub={subject ? t('till.misc_sub', { vat }) : t('till.misc_sub_novat')} onClose={onClose}
      footer={<>
        <Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
        <Button arrow disabled={!ok} onClick={confirm}>{t('till.weight_add')}<Keycap k="↵" /></Button>
      </>}>
      <div ref={root} className="space-y-3">
        <Field label={t('till.misc_name')} hint={t('till.misc_name_hint')}>
          <input className="input" maxLength={50} placeholder={divers} value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('till.misc_price')}>
            <input className="input num text-[20px] font-extrabold" dir="ltr" inputMode="decimal" autoFocus aria-label={t('till.misc_price')} value={price} onChange={(e) => setPrice(e.target.value)} />
          </Field>
          <Field label={t('till.qty')}>
            <input className="input num text-[20px] font-extrabold" dir="ltr" inputMode="decimal" aria-label={t('till.qty')} value={qty} onFocus={(e) => e.target.select()} onChange={(e) => setQty(e.target.value)} />
          </Field>
        </div>
        {code && <div className="text-[12.5px] text-body">{t('catalog.barcode')} : <span className="num" dir="ltr">{code}</span></div>}
        <div className="flex items-baseline justify-between rounded-btn border border-line px-3 py-2 text-[14px]">
          <span className="text-body">{t('ticket.total')}</span>
          <span className="num text-[18px] font-extrabold text-ink">{money(ok ? Math.round(p * q * 100) / 100 : 0)}</span>
        </div>
      </div>
    </Modal>
  )
}

/** A code no product carries: sell it as "divers", create the product here, or cancel. */
export function UnknownCode({ code, onClose, onMisc, onCreate }: { code: string; onClose: () => void; onMisc: () => void; onCreate: () => void }) {
  const { t } = useI18n()
  const s = useSession()
  const root = useRef<HTMLDivElement>(null)
  const create = s.can('catalog.manage')
  const misc = s.can('sales.misc_line')
  useKeys({ Enter: () => { if (misc) onMisc() } }, { inside: root })
  return (
    <Modal title={t('till.unknown_title')} sub={<span className="num" dir="ltr">{code}</span>} onClose={onClose}
      footer={<Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>}>
      <div ref={root} className="space-y-3">
        <Note tone="warn">{create ? t('till.unknown_sub_manage') : misc ? t('till.unknown_sub_misc') : t('till.unknown_sub')}</Note>
        <div className="grid gap-2 sm:grid-cols-2">
          {misc && <Button size="lg" icon={<Tag className="h-4 w-4" />} onClick={onMisc}>{t('till.unknown_misc')}<Keycap k="↵" /></Button>}
          {create && <Button size="lg" variant="secondary" icon={<PackagePlus className="h-4 w-4" />} onClick={onCreate}>{t('till.unknown_create')}</Button>}
        </div>
      </div>
    </Modal>
  )
}

/** The product created right at the till: name, selling price, family, barcode (filled in). */
export function QuickProduct({ code, families, warehouse, onClose, onDone }: {
  code: string; families: Array<{ id: string; name: string; name_ar: string | null }>; warehouse: string
  onClose: () => void; onDone: (id: string) => void
}) {
  const { t, nm } = useI18n()
  const s = useSession()
  const { busy, run } = useAction()
  const [name, setName] = useState('')
  const [price, setPrice] = useState('')
  const [family, setFamily] = useState('')
  const [barcode, setBarcode] = useState(code)
  const [stock, setStock] = useState('')
  const withStock = s.has('stock') && s.can('stock.manage')
  const p = Math.round(num(price) * 100) / 100
  const ok = name.trim().length >= 2 && p > 0
  const save = () => run(async () => {
    const st = Math.round(num(stock) * 1000) / 1000
    const r = await rpc('upsert_product', { p_org: s.org, p_product: {
      name: name.trim(), price_detail: p, family_id: family || null, barcodes: barcode.trim() ? [barcode.trim()] : [],
      ...(withStock && st > 0 ? { opening_stock: { warehouse_id: warehouse, qty: st } } : {}),
    } })
    onDone(r.id)
  }, t('till.product_created'))
  return (
    <Modal title={t('till.unknown_create')} sub={t('till.quick_sub')} onClose={onClose}
      footer={<>
        <Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
        <Button busy={busy} disabled={!ok} onClick={save}>{t('till.quick_save')}</Button>
      </>}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (ok && !busy) save() }}>
        <Field label={t('catalog.name')}><input className="input" autoFocus required maxLength={120} value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('till.misc_price')}><input className="input num text-[18px] font-bold" dir="ltr" inputMode="decimal" aria-label={t('till.misc_price')} value={price} onChange={(e) => setPrice(e.target.value)} /></Field>
          <Field label={t('catalog.family')}>
            <select className="input" value={family} onChange={(e) => setFamily(e.target.value)} aria-label={t('catalog.family')}>
              <option value="">—</option>
              {families.map((f) => <option key={f.id} value={f.id}>{nm(f)}</option>)}
            </select>
          </Field>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('catalog.barcode')}><input className="input num" dir="ltr" data-scan="own" maxLength={64} value={barcode} onChange={(e) => setBarcode(e.target.value)} /></Field>
          {withStock && <Field label={t('catalog.opening_stock')}><input className="input num" dir="ltr" inputMode="decimal" value={stock} onChange={(e) => setStock(e.target.value)} /></Field>}
        </div>
        <button type="submit" hidden />
      </form>
    </Modal>
  )
}
