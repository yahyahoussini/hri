// Deposits on crates and bottles (consigne), both ways: what the shop owes each supplier, what each customer holds.
// A simple ledger per partner, with quick entries and a printable slip. It touches neither the stock nor the till.
import { useRef, useState } from 'react'
import { Plus, Printer, Recycle } from 'lucide-react'
import { newId, rpc } from '../../lib/api'
import { useI18n } from '../../lib/i18n'
import { useSession } from '../../lib/session'
import { Button, Card, Empty, Field, Modal, Note, Refused, Seg, Spinner, Stat, TableBox, useAction, useLoad } from '../../ui/kit'
import { PrintCopy } from '../charges/shared'
import { cents, num } from './shared'

type Side = 'supplier' | 'customer'
type Dir = 'in' | 'out'
interface Move { side: Side; partnerId?: string; itemId?: string; dir?: Dir }

/** The words of a move, as the person at the counter says them. */
const dirKey = (side: Side, dir: Dir) => (side === 'supplier' ? (dir === 'in' ? 'purchases.dep_received' : 'purchases.dep_returned') : (dir === 'out' ? 'purchases.dep_given' : 'purchases.dep_back'))
const SUGGESTED = ['casier', 'bouteille', 'palette', 'gaz'] as const

export function DepositsTab({ version, onChanged }: { version: number; onChanged: () => void }) {
  const { t, money, qty, date } = useI18n()
  const s = useSession()
  const o = useLoad(() => rpc('deposit_overview', { p_org: s.org }), [s.org, version])
  const [move, setMove] = useState<Move | null>(null)
  const [items, setItems] = useState(false)
  const [slip, setSlip] = useState<{ side: Side; id: string } | null>(null)
  const d = o.data
  const changed = () => { o.reload(); onChanged() }
  const open: any[] = d?.open ?? []
  const sum = (side: Side) => ({ n: open.filter((x) => x.side === side).reduce((a, x) => a + Number(x.qty), 0), v: cents(open.filter((x) => x.side === side).reduce((a, x) => a + Number(x.value), 0)) })
  const sup = sum('supplier'), cus = sum('customer')

  const side = (which: Side) => {
    const rows = open.filter((x) => x.side === which)
    return (
      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center gap-2 border-b border-line p-3">
          <h3 className="me-auto text-[14px] font-extrabold">{t(which === 'supplier' ? 'purchases.dep_suppliers' : 'purchases.dep_customers')}</h3>
          <Button size="sm" variant="soft" icon={<Plus className="h-4 w-4" />} disabled={!d || d.items.length === 0} onClick={() => setMove({ side: which })}>{t('purchases.dep_new')}</Button>
        </div>
        {rows.length === 0 ? <p className="p-4 text-[13.5px] text-body">{t(which === 'supplier' ? 'purchases.dep_none_suppliers' : 'purchases.dep_none_customers')}</p> : (
          <TableBox>
            <table className="w-full min-w-[560px]" data-side={which}>
              <thead><tr>
                <th className="th">{t(which === 'supplier' ? 'purchases.supplier' : 'purchases.dep_customer')}</th><th className="th">{t('purchases.dep_item')}</th>
                <th className="th text-end">{t(which === 'supplier' ? 'purchases.dep_we_owe' : 'purchases.dep_they_hold')}</th><th className="th text-end">{t('purchases.dep_value')}</th><th className="th" />
              </tr></thead>
              <tbody>
                {rows.map((x) => (
                  <tr key={`${x.partner_id}-${x.item_id}`} className="row">
                    <td className="td"><div className="font-bold">{x.partner_name}</div><div className="text-[12px] text-mute">{date(x.last_at)}</div></td>
                    <td className="td">{x.item_name}</td>
                    <td className="td num text-end text-[15px] font-extrabold">{qty(x.qty)}</td>
                    <td className="td num text-end">{money(x.value, false)}</td>
                    <td className="td">
                      <div className="flex justify-end gap-1.5">
                        {(which === 'supplier' ? (['in', 'out'] as Dir[]) : (['out', 'in'] as Dir[])).map((dir) => (
                          <Button key={dir} size="sm" variant="secondary" onClick={() => setMove({ side: which, partnerId: x.partner_id, itemId: x.item_id, dir })}>{t(dirKey(which, dir))}</Button>
                        ))}
                        <Button size="sm" variant="ghost" icon={<Printer className="h-4 w-4" />} aria-label={t('purchases.dep_slip')} onClick={() => setSlip({ side: which, id: x.partner_id })} />
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableBox>
        )}
      </Card>
    )
  }

  return (
    <div className="space-y-4">
      <Note tone="brand">{t('purchases.dep_not_linked')}</Note>
      {o.error ? <Refused error={o.error} /> : !d ? <Spinner /> : (
        <>
          <div className="grid gap-3 sm:grid-cols-3">
            <Stat tone="brand" label={t('purchases.dep_we_owe_total')} value={money(sup.v)} sub={t('purchases.dep_units', { qty: qty(sup.n) })} />
            <Stat label={t('purchases.dep_they_hold_total')} value={money(cus.v)} sub={t('purchases.dep_units', { qty: qty(cus.n) })} />
            <Stat label={t('purchases.dep_items')} value={d.items.filter((i: any) => i.is_active).length}
              sub={<button type="button" className="font-bold text-brand underline" onClick={() => setItems(true)}>{t('purchases.dep_items_edit')}</button>} />
          </div>
          {d.items.length === 0 ? (
            <Card><Empty icon={<Recycle className="h-5 w-5" />} title={t('purchases.dep_no_items')} sub={t('purchases.dep_no_items_sub')}
              action={<Button onClick={() => setItems(true)}>{t('purchases.dep_items_edit')}</Button>} /></Card>
          ) : (
            <>
              {side('supplier')}
              {side('customer')}
            </>
          )}
        </>
      )}
      {move && d && <MoveModal move={move} data={d} onClose={() => setMove(null)} onDone={() => { setMove(null); changed() }} />}
      {items && d && <ItemsModal items={d.items} onClose={() => setItems(false)} onChanged={changed} />}
      {slip && <SlipModal side={slip.side} id={slip.id} onClose={() => setSlip(null)} />}
    </div>
  )
}

function MoveModal({ move, data, onClose, onDone }: { move: Move; data: any; onClose: () => void; onDone: () => void }) {
  const { t, money } = useI18n()
  const s = useSession()
  const { busy, run } = useAction()
  const items: any[] = data.items.filter((i: any) => i.is_active || i.id === move.itemId)
  const partners: any[] = move.side === 'supplier' ? data.suppliers : data.customers
  const [partner, setPartner] = useState(move.partnerId ?? partners[0]?.id ?? '')
  const [item, setItem] = useState(move.itemId ?? items[0]?.id ?? '')
  const [dir, setDir] = useState<Dir>(move.dir ?? (move.side === 'supplier' ? 'in' : 'out'))
  const [n, setN] = useState('1')
  const [note, setNote] = useState('')
  const [clientId] = useState(newId)
  const sending = useRef(false)
  const value = num(n) ?? 0
  const it = items.find((i) => i.id === item)
  const ready = partner && item && value > 0
  const save = () => {
    if (sending.current || !ready) return
    sending.current = true
    run(async () => {
      await rpc('record_deposit', { p_org: s.org, p_move: {
        client_uuid: clientId, item_id: item, direction: dir, qty: value, note: note.trim() || undefined,
        ...(move.side === 'supplier' ? { supplier_id: partner } : { customer_id: partner }),
      } })
      onDone()
    }, t('purchases.dep_saved')).finally(() => { sending.current = false })
  }
  const dirs: Dir[] = move.side === 'supplier' ? ['in', 'out'] : ['out', 'in']
  return (
    <Modal title={t(move.side === 'supplier' ? 'purchases.dep_title_supplier' : 'purchases.dep_title_customer')} onClose={onClose}
      footer={<>
        <Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
        <Button busy={busy} disabled={!ready} onClick={save}>{t('common.save')}</Button>
      </>}>
      <div className="space-y-4">
        <Seg value={dir} onChange={setDir} options={dirs.map((x) => ({ value: x, label: t(dirKey(move.side, x)) }))} />
        <Field label={t(move.side === 'supplier' ? 'purchases.supplier' : 'purchases.dep_customer')}>
          <select className="input" value={partner} onChange={(e) => setPartner(e.target.value)}>
            {partners.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('purchases.dep_item')}>
            <select className="input" value={item} onChange={(e) => setItem(e.target.value)}>{items.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}</select>
          </Field>
          <Field label={t('purchases.qty')}>
            <input className="input num text-[18px] font-extrabold" dir="ltr" inputMode="decimal" autoFocus value={n} onFocus={(e) => e.target.select()}
              onChange={(e) => setN(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') save() }} />
          </Field>
        </div>
        <Field label={t('common.note')}><input className="input" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        {it && value > 0 && <p className="text-[13px] text-body">{t('purchases.dep_worth', { amount: money(cents(value * Number(it.unit_value))) })}</p>}
      </div>
    </Modal>
  )
}

function ItemsModal({ items, onClose, onChanged }: { items: any[]; onClose: () => void; onChanged: () => void }) {
  const { t, money } = useI18n()
  const s = useSession()
  const { busy, run } = useAction()
  const [name, setName] = useState('')
  const [value, setValue] = useState('')
  const [edit, setEdit] = useState<string | null>(null)
  const v = num(value)
  const ready = name.trim().length > 0 && (value.trim() === '' || (v !== null && v >= 0))
  const save = () => {
    if (!ready) return
    run(async () => {
      await rpc('upsert_deposit_item', { p_org: s.org, p_item: { id: edit ?? undefined, name: name.trim(), unit_value: v ?? 0 } })
      setName(''); setValue(''); setEdit(null)
      onChanged()
    }, t('common.saved'))
  }
  return (
    <Modal title={t('purchases.dep_items')} sub={t('purchases.dep_items_sub')} onClose={onClose} footer={<Button variant="ghost" onClick={onClose}>{t('common.done')}</Button>}>
      <div className="space-y-4">
        {items.length > 0 && (
          <div className="divide-y divide-line rounded-btn border border-line">
            {items.map((i) => (
              <button key={i.id} type="button" className="flex w-full items-center gap-2 px-3 py-2 text-start hover:bg-brand-tint/40"
                onClick={() => { setEdit(i.id); setName(i.name); setValue(String(i.unit_value)) }}>
                <span className="font-bold">{i.name}</span>
                <span className="num ms-auto text-body">{money(i.unit_value)}</span>
              </button>
            ))}
          </div>
        )}
        {items.length === 0 && (
          <div className="flex flex-wrap gap-2">
            {SUGGESTED.map((k) => <Button key={k} size="sm" variant="soft" onClick={() => { setEdit(null); setName(t(`purchases.dep_suggest_${k}`)) }}>{t(`purchases.dep_suggest_${k}`)}</Button>)}
          </div>
        )}
        <div className="grid grid-cols-[1fr_130px] gap-3">
          <Field label={t('purchases.dep_item_name')}><input className="input" value={name} onChange={(e) => setName(e.target.value)} /></Field>
          <Field label={t('purchases.dep_unit_value')}>
            <input className="input num" dir="ltr" inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') save() }} />
          </Field>
        </div>
        <Button busy={busy} disabled={!ready} onClick={save}>{edit ? t('common.save') : t('purchases.dep_item_add')}</Button>
      </div>
    </Modal>
  )
}

/** One partner's crates: what is open and the last moves, with a slip to print and sign. */
function SlipModal({ side, id, onClose }: { side: Side; id: string; onClose: () => void }) {
  const { t, money, qty, date } = useI18n()
  const s = useSession()
  const a = useLoad(() => rpc('deposit_account', { p_org: s.org, ...(side === 'supplier' ? { p_supplier: id } : { p_customer: id }) }), [side, id])
  const d = a.data
  const body = d && (
    <div>
      <table className="w-full">
        <thead><tr><th className="th">{t('purchases.dep_item')}</th><th className="th text-end">{t(side === 'supplier' ? 'purchases.dep_we_owe' : 'purchases.dep_they_hold')}</th><th className="th text-end">{t('purchases.dep_unit_value')}</th><th className="th text-end">{t('purchases.dep_value')}</th></tr></thead>
        <tbody>
          {d.open.map((x: any) => (
            <tr key={x.item_id} className="row"><td className="td font-bold">{x.item_name}</td><td className="td num text-end">{qty(x.qty)}</td><td className="td num text-end">{money(x.unit_value, false)}</td><td className="td num text-end font-bold">{money(x.value, false)}</td></tr>
          ))}
        </tbody>
      </table>
      <h4 className="mb-1 mt-4 text-[12px] font-bold uppercase tracking-wider text-mute">{t('purchases.dep_moves')}</h4>
      <div className="space-y-1 text-[13px]">
        {d.moves.map((m: any) => (
          <div key={m.id} className="flex gap-2"><span className="num text-body">{date(m.created_at)}</span><span className="font-semibold">{t(dirKey(side, m.direction))}</span><span>{m.item_name}</span><span className="num ms-auto">{qty(Math.abs(Number(m.qty)))}</span></div>
        ))}
      </div>
    </div>
  )
  return (
    <Modal title={d ? t('purchases.dep_slip_title', { name: d.name }) : '…'} onClose={onClose}
      footer={<>
        <Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
        <Button icon={<Printer className="h-4 w-4" />} disabled={!d} onClick={() => window.print()}>{t('common.print')}</Button>
      </>}>
      {a.error ? <Refused error={a.error} /> : !d ? <Spinner /> : body}
      {d && (
        <PrintCopy sheet>
          <div className="bg-white p-[12mm] text-[10.5pt] text-ink" data-slip>
            <div className="border-b-2 border-ink pb-3">
              <div className="text-[15pt] font-extrabold">{s.m.org_name}</div>
              <div className="mt-1 text-[12pt] font-bold">{t('purchases.dep_slip_title', { name: d.name })}</div>
              <div className="text-[10pt]">{date(d.today)}</div>
            </div>
            <div className="mt-4">{body}</div>
            <div className="mt-10 grid grid-cols-2 gap-10 text-[10pt]">
              <div className="border-t border-ink pt-1">{t('purchases.dep_sign_shop')}</div>
              <div className="border-t border-ink pt-1">{t('purchases.dep_sign_partner')}</div>
            </div>
          </div>
        </PrintCopy>
      )}
    </Modal>
  )
}
