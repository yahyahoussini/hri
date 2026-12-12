// Buying: deliveries from suppliers, what the shop owes each of them, and paying them.
import { useState } from 'react'
import { Plus, Trash2, Truck, Wallet } from 'lucide-react'
import { newId, rpc } from '../lib/api'
import { useI18n } from '../lib/i18n'
import { useSession } from '../lib/session'
import { Badge, Button, Card, Empty, Field, Modal, Note, PageHead, Refused, Spinner, Toggle, cx, useAction, useLoad } from '../ui/kit'

const num = (v: string) => { const n = Number(String(v).replace(',', '.')); return v === '' || Number.isNaN(n) ? null : n }

export default function Purchases() {
  const { t } = useI18n()
  return (
    <div>
      <PageHead kicker={t('purchases.kicker')} title={t('nav.purchases')} sub={t('purchases.sub')} />
      <Deliveries />
    </div>
  )
}

function Deliveries() {
  const { t, money, date } = useI18n()
  const s = useSession()
  const purchases = useLoad(() => rpc('list_purchases', { p_org: s.org }), [s.org])
  const suppliers = useLoad(() => rpc('list_suppliers', { p_org: s.org }), [s.org])
  const [receive, setReceive] = useState(false)
  const [pay, setPay] = useState<any | null>(null)
  const reload = () => { purchases.reload(); suppliers.reload() }
  const rows: any[] = purchases.data ?? []
  const sups: any[] = suppliers.data ?? []
  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_320px]">
      <Card className="overflow-hidden">
        <div className="flex items-center justify-between gap-3 border-b border-line p-3">
          <div className="text-[14px] font-extrabold text-ink">{t('purchases.title')}</div>
          <Button size="sm" icon={<Truck className="h-4 w-4" />} onClick={() => setReceive(true)}>{t('purchases.receive')}</Button>
        </div>
        {purchases.error ? <Refused error={purchases.error} /> : purchases.loading && !purchases.data ? <Spinner /> : rows.length === 0 ? <Empty icon={<Truck className="h-5 w-5" />} title={t('purchases.none')} /> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px]">
              <thead><tr><th className="th">{t('common.date')}</th><th className="th">{t('purchases.supplier')}</th><th className="th">{t('stock.warehouse')}</th><th className="th text-end">{t('ticket.total')}</th><th className="th text-end">{t('purchases.paid')}</th></tr></thead>
              <tbody>
                {rows.map((p) => (
                  <tr key={p.id} className="row">
                    <td className="td num text-body">{date(p.created_at, true)}</td>
                    <td className="td font-semibold">{p.supplier_name ?? '—'}{p.ref_no ? <span className="num ms-2 text-[12px] text-mute" dir="ltr">{p.ref_no}</span> : null}</td>
                    <td className="td text-body">{p.warehouse_name}</td>
                    <td className="td num text-end font-bold">{money(p.total, false)}</td>
                    <td className="td num text-end">{p.paid >= p.total ? <Badge tone="ok">{t('purchases.paid_full')}</Badge> : money(p.paid, false)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      <Card className="self-start overflow-hidden">
        <div className="border-b border-line p-3 text-[14px] font-extrabold text-ink">{t('purchases.suppliers')}</div>
        {suppliers.error ? <Refused error={suppliers.error} /> : sups.length === 0 ? <p className="p-4 text-[13.5px] text-body">{t('purchases.no_suppliers')}</p> : sups.map((x) => (
          <div key={x.id} className="row flex items-center gap-3 px-3 py-2.5">
            <div className="min-w-0 flex-1"><div className="truncate text-[14px] font-bold">{x.name}</div><div className="text-[12px] text-body">{x.balance > 0 ? t('purchases.we_owe', { amount: money(x.balance) }) : t('purchases.settled')}</div></div>
            {x.balance > 0 && <Button size="sm" variant="soft" icon={<Wallet className="h-4 w-4" />} onClick={() => setPay(x)}>{t('purchases.pay')}</Button>}
          </div>
        ))}
      </Card>
      {receive && <ReceiveForm suppliers={sups} onClose={() => setReceive(false)} onDone={() => { setReceive(false); reload() }} />}
      {pay && <PaySupplier supplier={pay} onClose={() => setPay(null)} onDone={() => { setPay(null); reload() }} />}
    </div>
  )
}

interface LineRow { product_id: string; qty: string; unit_cost: string }

function ReceiveForm({ suppliers, onClose, onDone }: { suppliers: any[]; onClose: () => void; onDone: () => void }) {
  const { t, money, nm } = useI18n()
  const s = useSession()
  const { busy, run } = useAction()
  const products = useLoad(() => rpc('list_products', { p_org: s.org }), [s.org])
  const [supplier, setSupplier] = useState<string>(suppliers[0]?.id ?? 'new')
  const [newName, setNewName] = useState('')
  const [wh, setWh] = useState<string>((s.m.warehouses.find((w) => w.kind === 'depot') ?? s.m.warehouses[0])?.id ?? '')
  const [ref, setRef] = useState('')
  const [lines, setLines] = useState<LineRow[]>([{ product_id: '', qty: '', unit_cost: '' }])
  const [paid, setPaid] = useState('')
  const [fromTill, setFromTill] = useState(false)
  const [clientId] = useState(newId)
  const list: any[] = products.data ?? []
  const setLine = (i: number, patch: Partial<LineRow>) => setLines(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)))
  const good = lines.filter((l) => l.product_id && (num(l.qty) ?? 0) > 0 && num(l.unit_cost) !== null)
  const total = good.reduce((n, l) => n + (num(l.qty) ?? 0) * (num(l.unit_cost) ?? 0), 0)
  const paidValue = num(paid) ?? 0
  const tillOpen = !!s.register?.open_session
  const save = () => run(async () => {
    let supplierId: string | null = supplier === 'new' ? null : supplier
    if (supplier === 'new' && newName.trim()) supplierId = (await rpc('upsert_supplier', { p_org: s.org, p_supplier: { name: newName } })).id
    await rpc('receive_purchase', { p_org: s.org, p_purchase: {
      client_uuid: clientId, supplier_id: supplierId, warehouse_id: wh, ref_no: ref || null,
      lines: good.map((l) => ({ product_id: l.product_id, qty: num(l.qty), unit_cost: num(l.unit_cost) })),
      paid: paidValue, ...(fromTill && tillOpen && paidValue > 0 ? { pay_from_register_id: s.register!.id } : {}),
    } })
    onDone()
  }, t('purchases.received'))
  return (
    <Modal wide title={t('purchases.receive')} sub={t('purchases.receive_sub')} onClose={onClose}
      footer={<>
        <div className="me-auto text-[14px] text-body">{t('ticket.total')} <b className="num text-[17px] text-ink">{money(total)}</b></div>
        <Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
        <Button busy={busy} disabled={good.length === 0 || !wh || paidValue > total} onClick={save}>{t('purchases.receive_confirm')}</Button>
      </>}>
      <div className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label={t('purchases.supplier')}>
            <select className="input" value={supplier} onChange={(e) => setSupplier(e.target.value)}>
              {suppliers.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
              <option value="new">{t('purchases.new_supplier')}</option>
            </select>
          </Field>
          {supplier === 'new'
            ? <Field label={t('purchases.supplier_name')}><input className="input" value={newName} onChange={(e) => setNewName(e.target.value)} /></Field>
            : <Field label={t('purchases.ref')}><input className="input" dir="ltr" value={ref} onChange={(e) => setRef(e.target.value)} /></Field>}
          <Field label={t('purchases.into')}>
            <select className="input" value={wh} onChange={(e) => setWh(e.target.value)}>{s.m.warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</select>
          </Field>
        </div>
        <div className="space-y-2">
          {lines.map((l, i) => (
            <div key={i} className="grid grid-cols-[1fr_auto] gap-2 sm:grid-cols-[1fr_110px_130px_auto]">
              <select className="input" value={l.product_id} onChange={(e) => {
                const p = list.find((x) => x.id === e.target.value)
                setLine(i, { product_id: e.target.value, unit_cost: l.unit_cost || (p?.cost_price ? String(p.cost_price) : '') })
              }}>
                <option value="">{t('purchases.pick_product')}</option>
                {list.map((p) => <option key={p.id} value={p.id}>{nm(p)}</option>)}
              </select>
              <button type="button" aria-label={t('common.remove')} className="rounded-btn p-2 text-body hover:bg-bad-tint hover:text-bad sm:order-last" onClick={() => setLines(lines.length > 1 ? lines.filter((_, j) => j !== i) : lines)}><Trash2 className="h-4 w-4" /></button>
              <input className="input num" dir="ltr" inputMode="decimal" placeholder={t('stock.qty')} value={l.qty} onChange={(e) => setLine(i, { qty: e.target.value })} />
              <input className="input num" dir="ltr" inputMode="decimal" placeholder={t('purchases.unit_cost')} value={l.unit_cost} onChange={(e) => setLine(i, { unit_cost: e.target.value })} />
            </div>
          ))}
          <Button size="sm" variant="soft" icon={<Plus className="h-4 w-4" />} onClick={() => setLines([...lines, { product_id: '', qty: '', unit_cost: '' }])}>{t('purchases.add_line')}</Button>
        </div>
        <div className="grid items-end gap-3 sm:grid-cols-2">
          <Field label={t('purchases.paid_now')} hint={t('purchases.paid_hint')}><input className="input num" dir="ltr" inputMode="decimal" placeholder="0" value={paid} onChange={(e) => setPaid(e.target.value)} /></Field>
          {tillOpen && paidValue > 0 && <label className="flex items-center gap-2 pb-2 text-[13.5px] font-bold text-body"><Toggle on={fromTill} onChange={setFromTill} label={t('purchases.from_till')} />{t('purchases.from_till')}</label>}
        </div>
        {paidValue < total && supplier === 'new' && !newName.trim() && good.length > 0 && <Note tone="warn">{t('err.supplier_required')}</Note>}
      </div>
    </Modal>
  )
}

function PaySupplier({ supplier, onClose, onDone }: { supplier: any; onClose: () => void; onDone: () => void }) {
  const { t, money } = useI18n()
  const s = useSession()
  const { busy, run } = useAction()
  const [amount, setAmount] = useState(String(supplier.balance))
  const [fromTill, setFromTill] = useState(false)
  const value = num(amount) ?? 0
  const tillOpen = !!s.register?.open_session
  return (
    <Modal title={t('purchases.pay')} sub={`${supplier.name} · ${t('purchases.we_owe', { amount: money(supplier.balance) })}`} onClose={onClose}
      footer={<>
        <Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
        <Button busy={busy} disabled={value <= 0 || value > supplier.balance} onClick={() => run(async () => {
          await rpc('record_supplier_payment', { p_org: s.org, p_supplier: supplier.id, p_amount: value, p_note: null, p_pay_from_register: fromTill && tillOpen ? s.register!.id : null })
          onDone()
        }, t('common.saved'))}>{t('purchases.pay_confirm')}</Button>
      </>}>
      <div className="space-y-4">
        <Field label={t('common.amount')}><input className="input num text-[20px] font-bold" dir="ltr" inputMode="decimal" autoFocus value={amount} onFocus={(e) => e.target.select()} onChange={(e) => setAmount(e.target.value)} /></Field>
        {tillOpen && <label className="flex items-center gap-2 text-[13.5px] font-bold text-body"><Toggle on={fromTill} onChange={setFromTill} label={t('purchases.from_till')} />{t('purchases.from_till')}</label>}
      </div>
    </Modal>
  )
}
