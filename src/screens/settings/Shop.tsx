// Settings › Shop: who the shop is, as printed on its tickets and invoices (name, address, phone,
// ICE and the other legal identifiers), the rules of the till (default VAT, selling below zero, the
// cashier's largest discount) and the tills themselves. The closing time lives in the Reports tab.
import { useState } from 'react'
import { Plus, Store } from 'lucide-react'
import { HriError, rpc } from '../../lib/api'
import { useI18n } from '../../lib/i18n'
import { useSession } from '../../lib/session'
import { Badge, Button, Card, Field, Note, Refused, Spinner, Toggle, useAction, useLoad } from '../../ui/kit'

const VATS = [0, 7, 10, 14, 20]
const ICE = /^\d{15}$/

export default function ShopSettings() {
  const { t } = useI18n()
  const s = useSession()
  const identity = useLoad(() => rpc('get_shop_identity', { p_org: s.org }), [s.org])
  if (!s.can('org.manage')) return <Note tone="warn">{t('shop.owner_only')}</Note>
  if (identity.error) return <Refused error={identity.error} />
  if (!identity.data) return <Spinner />
  return (
    <div className="space-y-4">
      <ShopForm identity={identity.data} onSaved={identity.reload} />
      <Tills />
    </div>
  )
}

function ShopForm({ identity, onSaved }: { identity: any; onSaved: () => void }) {
  const { t } = useI18n()
  const s = useSession()
  const { busy, run } = useAction()
  const st = s.m.settings
  const [f, setF] = useState({
    name: s.m.org_name ?? '', city: s.m.city ?? '', address: st.address ?? '', phone: st.phone ?? '', ice: st.ice ?? '',
    legal_name: identity.legal_name ?? '', tax_id: identity.tax_id ?? '', rc: identity.rc ?? '', patente: identity.patente ?? '', cnss: identity.cnss ?? '',
    invoice_note: identity.invoice_note ?? '', ticket_footer: st.ticket_footer ?? '',
    default_vat_rate: String(st.default_vat_rate ?? 20), vat_subject: st.vat_subject !== false, vat_mention: st.vat_mention ?? '',
    allow_negative_stock: !!st.allow_negative_stock, cashier_max_discount_pct: String(st.cashier_max_discount_pct ?? 0),
  })
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value })
  const pct = Number(f.cashier_max_discount_pct.replace(',', '.'))
  const problems = [
    f.name.trim().length < 2 && t('shop.name_short'),
    f.ice.trim() !== '' && !ICE.test(f.ice.trim()) && t('shop.ice_bad'),
    !(f.cashier_max_discount_pct.trim() !== '' && pct >= 0 && pct <= 100) && t('shop.discount_bad'),
  ].filter(Boolean) as string[]

  const save = () => run(async () => {
    await rpc('update_org_settings', { p_org: s.org, p_settings: {
      name: f.name.trim(), city: f.city, address: f.address, phone: f.phone, ice: f.ice, ticket_footer: f.ticket_footer,
      default_vat_rate: Number(f.default_vat_rate), vat_subject: f.vat_subject, vat_mention: f.vat_mention,
      allow_negative_stock: f.allow_negative_stock, cashier_max_discount_pct: pct,
    } })
    await rpc('set_shop_identity', { p_org: s.org, p_identity: {
      legal_name: f.legal_name, tax_id: f.tax_id, rc: f.rc, patente: f.patente, cnss: f.cnss, invoice_note: f.invoice_note,
    } })
    await s.reload()
    onSaved()
  }, t('common.saved'))

  return (
    <form onSubmit={(e) => { e.preventDefault(); if (!problems.length) save() }} className="space-y-4">
      <Card className="p-4 sm:p-5">
        <h2 className="text-[16px] font-extrabold text-ink">{t('shop.who')}</h2>
        <p className="mb-3 text-[13px] text-body">{t('shop.who_sub')}</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('shop.name')}><input className="input" maxLength={80} value={f.name} onChange={set('name')} /></Field>
          <Field label={t('shop.city')}><input className="input" maxLength={60} value={f.city} onChange={set('city')} /></Field>
          <Field label={t('shop.address')} className="sm:col-span-2"><input className="input" maxLength={160} value={f.address} onChange={set('address')} /></Field>
          <Field label={t('common.phone')}><input className="input" dir="ltr" inputMode="tel" maxLength={30} value={f.phone} onChange={set('phone')} /></Field>
          <Field label={t('shop.ticket_footer')} hint={t('shop.ticket_footer_hint')}><input className="input" maxLength={120} value={f.ticket_footer} onChange={set('ticket_footer')} /></Field>
        </div>
      </Card>

      <Card className="p-4 sm:p-5">
        <h2 className="text-[16px] font-extrabold text-ink">{t('shop.legal')}</h2>
        <p className="mb-3 text-[13px] text-body">{t('shop.legal_sub')}</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('shop.legal_name')} hint={t('shop.legal_name_hint')} className="sm:col-span-2"><input className="input" maxLength={80} value={f.legal_name} onChange={set('legal_name')} /></Field>
          <Field label={t('shop.ice')} hint={t('shop.ice_hint')}><input className="input num" dir="ltr" inputMode="numeric" maxLength={15} value={f.ice} onChange={(e) => setF({ ...f, ice: e.target.value.replace(/\D/g, '') })} /></Field>
          <Field label={t('shop.tax_id')}><input className="input num" dir="ltr" maxLength={80} value={f.tax_id} onChange={set('tax_id')} /></Field>
          <Field label={t('shop.rc')}><input className="input num" dir="ltr" maxLength={80} value={f.rc} onChange={set('rc')} /></Field>
          <Field label={t('shop.patente')}><input className="input num" dir="ltr" maxLength={80} value={f.patente} onChange={set('patente')} /></Field>
          <Field label={t('shop.cnss')}><input className="input num" dir="ltr" maxLength={80} value={f.cnss} onChange={set('cnss')} /></Field>
          <Field label={t('shop.invoice_note')} hint={t('shop.invoice_note_hint')} className="sm:col-span-2">
            <textarea className="input min-h-[70px]" maxLength={300} value={f.invoice_note} onChange={set('invoice_note')} />
          </Field>
        </div>
      </Card>

      <Card className="p-4 sm:p-5">
        <h2 className="mb-3 text-[16px] font-extrabold text-ink">{t('shop.rules')}</h2>
        <div className="mb-4 flex items-start gap-3" data-vat-switch="">
          <Toggle on={f.vat_subject} label={t('shop.vat_subject')} onChange={(v) => setF({ ...f, vat_subject: v })} />
          <div>
            <div className="text-[14px] font-bold text-ink">{t('shop.vat_subject')}</div>
            <div className="text-[12.5px] text-body">{t('shop.vat_subject_hint')}</div>
          </div>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          {f.vat_subject ? (
            <Field label={t('shop.vat')} hint={t('shop.vat_hint')}>
              <select className="input" value={f.default_vat_rate} onChange={set('default_vat_rate')}>
                {VATS.map((v) => <option key={v} value={String(v)}>{v} %</option>)}
              </select>
            </Field>
          ) : (
            <Field label={t('shop.vat_mention')} hint={t('shop.vat_mention_hint', { text: t('invoice.no_vat') })}>
              <input className="input" maxLength={160} placeholder={t('invoice.no_vat')} value={f.vat_mention} onChange={set('vat_mention')} />
            </Field>
          )}
          <Field label={t('shop.max_discount')} hint={t('shop.max_discount_hint')}><input className="input num" dir="ltr" inputMode="decimal" value={f.cashier_max_discount_pct} onChange={set('cashier_max_discount_pct')} /></Field>
        </div>
        <div className="mt-4 flex items-start gap-3">
          <Toggle on={f.allow_negative_stock} label={t('shop.negative')} onChange={(v) => setF({ ...f, allow_negative_stock: v })} />
          <div>
            <div className="text-[14px] font-bold text-ink">{t('shop.negative')}</div>
            <div className="text-[12.5px] text-body">{t('shop.negative_hint')}</div>
          </div>
        </div>
      </Card>

      {problems.map((p) => <Note key={p} tone="warn">{p}</Note>)}
      <div className="flex justify-end">
        <Button type="submit" busy={busy} disabled={problems.length > 0}>{t('common.save')}</Button>
      </div>
    </form>
  )
}

/** The shop's tills: rename one, add one as far as the licence allows. */
function Tills() {
  const { t } = useI18n()
  const s = useSession()
  const { busy, run } = useAction()
  const [names, setNames] = useState<Record<string, string>>({})
  const [adding, setAdding] = useState('')
  const [limit, setLimit] = useState<number | null>(null)
  const regs = s.m.registers
  const max = s.m.licence?.max_registers ?? null
  const store = s.m.stores[0]
  const shopRoom = s.m.warehouses.find((w) => w.kind === 'shop' && w.store_id === store?.id) ?? s.m.warehouses[0]

  const rename = (id: string) => run(async () => {
    await rpc('upsert_register', { p_org: s.org, p_register: { id, name: (names[id] ?? '').trim() } })
    setNames((n) => { const next = { ...n }; delete next[id]; return next })
    await s.reload()
  }, t('common.saved'))

  const add = () => run(async () => {
    setLimit(null)
    try {
      await rpc('upsert_register', { p_org: s.org, p_register: { name: adding.trim(), store_id: store?.id, warehouse_id: shopRoom?.id } })
    } catch (e) {
      if (e instanceof HriError && e.code === 'till_limit') { setLimit(Number(e.detail?.max ?? max ?? regs.length)); return }
      throw e
    }
    setAdding('')
    await s.reload()
  })

  return (
    <Card className="p-4 sm:p-5">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-[16px] font-extrabold text-ink">{t('shop.tills')}</h2>
          <p className="text-[13px] text-body">{t('shop.tills_sub')}</p>
        </div>
        {max !== null && <Badge tone="brand">{t('shop.tills_count', { n: regs.length, max })}</Badge>}
      </div>
      <ul className="space-y-2">
        {regs.map((r) => {
          const value = names[r.id] ?? r.name
          const changed = value.trim() !== r.name && value.trim().length > 0
          return (
            <li key={r.id} className="flex flex-wrap items-center gap-2 rounded-btn border border-line p-2.5">
              <Store className="h-4 w-4 text-mute" />
              <span className="num w-12 font-bold text-body" dir="ltr">{r.code}</span>
              <input className="input min-w-[160px] flex-1" maxLength={40} aria-label={t('shop.till_name')} value={value} onChange={(e) => setNames({ ...names, [r.id]: e.target.value })} />
              {r.open_session && <Badge tone="ok">{t('shop.till_open')}</Badge>}
              <Button size="sm" variant="soft" disabled={!changed} onClick={() => rename(r.id)}>{t('shop.rename')}</Button>
            </li>
          )
        })}
      </ul>
      <form className="mt-3 flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); if (adding.trim()) add() }}>
        <Field label={t('shop.new_till')} className="min-w-[200px] flex-1"><input className="input" maxLength={40} value={adding} placeholder={t('shop.new_till_ph')} onChange={(e) => setAdding(e.target.value)} /></Field>
        <Button type="submit" variant="secondary" icon={<Plus className="h-4 w-4" />} busy={busy} disabled={!adding.trim()}>{t('shop.add_till')}</Button>
      </form>
      {limit !== null && <div className="mt-3"><Note tone="warn">{t('shop.till_limit', { max: limit })}</Note></div>}
    </Card>
  )
}
