// The suppliers' book: what the shop owes each one, their account line by line, paying them, sending goods back.
import { useState } from 'react'
import { Factory, HandCoins, Pencil, Plus, Printer, ReceiptText, Search, Undo2 } from 'lucide-react'
import { rpc } from '../../lib/api'
import { useI18n } from '../../lib/i18n'
import { useSession } from '../../lib/session'
import { Badge, Button, Card, Empty, Field, Modal, Note, Refused, Spinner, Stat, Toggle, cx, useAction, useLoad } from '../../ui/kit'
import { PrintCopy } from '../charges/shared'
import { CreditModal } from './Credit'
import { PayModal } from './Pay'
import { ReturnModal } from './Return'
import { StateBadge, isoDay, num } from './shared'

export function SuppliersTab({ version, onChanged }: { version: number; onChanged: () => void }) {
  const { t, money, date } = useI18n()
  const s = useSession()
  const [q, setQ] = useState('')
  const [inactive, setInactive] = useState(false)
  const list = useLoad(() => rpc('list_suppliers', { p_org: s.org, p_search: q || null, p_include_inactive: inactive }), [s.org, q, inactive, version])
  const [open, setOpen] = useState<string | null>(null)
  const [edit, setEdit] = useState<any | null>(null)
  const rows: any[] = list.data ?? []
  const owed = rows.reduce((n, x) => n + Math.max(Number(x.balance), 0), 0)
  const late = rows.reduce((n, x) => n + Number(x.overdue), 0)
  const changed = () => { list.reload(); onChanged() }
  const today = isoDay()
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <Stat tone="brand" label={t('purchases.owed_total')} value={money(owed)} sub={t('purchases.n_suppliers', { n: rows.filter((x) => x.balance > 0).length })} />
        <Stat label={t('purchases.overdue_total')} value={money(late)} sub={t('purchases.overdue_sub')} />
        <Stat label={t('purchases.advances')} value={money(rows.reduce((n, x) => n + Number(x.advance), 0))} sub={t('purchases.advances_sub')} />
      </div>
      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center gap-3 border-b border-line p-3">
          <div className="relative min-w-[200px] flex-1">
            <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-mute" />
            <input className="input ps-9" placeholder={t('purchases.search_supplier')} value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <label className="flex items-center gap-2 text-[13.5px] font-bold text-body"><Toggle on={inactive} onChange={setInactive} label={t('purchases.show_inactive')} />{t('purchases.show_inactive')}</label>
          <Button size="sm" icon={<Plus className="h-4 w-4" />} onClick={() => setEdit({})}>{t('purchases.add_supplier')}</Button>
        </div>
        {list.error ? <Refused error={list.error} /> : list.loading && !list.data ? <Spinner /> : rows.length === 0 ? (
          <Empty icon={<Factory className="h-5 w-5" />} title={t('purchases.no_suppliers')} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px]">
              <thead><tr>
                <th className="th">{t('purchases.supplier')}</th><th className="th text-end">{t('purchases.owed')}</th><th className="th text-end">{t('purchases.state_overdue')}</th>
                <th className="th text-end">{t('purchases.open_invoices')}</th><th className="th">{t('purchases.next_due')}</th><th className="th">{t('purchases.last_delivery')}</th>
              </tr></thead>
              <tbody>
                {rows.map((x) => (
                  <tr key={x.id} className="row cursor-pointer hover:bg-brand-tint/40" onClick={() => setOpen(x.id)}>
                    <td className="td">
                      <div className="font-bold">{x.name}{!x.is_active && <Badge className="ms-2">{t('purchases.inactive')}</Badge>}</div>
                      <div className="text-[12px] text-body">{[x.city, x.phone].filter(Boolean).join(' · ')}</div>
                    </td>
                    <td className={cx('td num text-end text-[15px] font-extrabold', x.balance > 0 ? 'text-ink' : 'text-mute')}>{money(x.balance, false)}</td>
                    <td className={cx('td num text-end font-bold', x.overdue > 0 ? 'text-bad' : 'text-mute')}>{money(x.overdue, false)}</td>
                    <td className="td num text-end">{x.open_count}</td>
                    <td className="td num">{!x.next_due ? <span className="text-body">—</span>
                      : String(x.next_due).slice(0, 10) < today ? <span className="font-bold text-bad">{t('purchases.overdue_since', { date: date(x.next_due) })}</span>
                      : <span className="text-body">{date(x.next_due)}</span>}</td>
                    <td className="td num text-body">{x.last_purchase_at ? date(x.last_purchase_at) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      {open && <StatementModal id={open} onClose={() => setOpen(null)} onChanged={changed} onEdit={(x) => { setOpen(null); setEdit(x) }} />}
      {edit && <SupplierForm supplier={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); changed() }} />}
    </div>
  )
}

function StatementModal({ id, onClose, onChanged, onEdit }: { id: string; onClose: () => void; onChanged: () => void; onEdit: (x: any) => void }) {
  const { t, money, date } = useI18n()
  const s = useSession()
  const st = useLoad(() => rpc('supplier_statement', { p_org: s.org, p_supplier: id }), [id])
  const [modal, setModal] = useState<null | 'pay' | 'return' | 'credit'>(null)
  const d = st.data
  const x = d?.supplier
  const done = () => { setModal(null); st.reload(); onChanged() }
  return (
    <Modal wide title={x?.name ?? '…'} sub={x ? [x.phone, x.city, x.ice ? t('purchases.ice_line', { ice: x.ice }) : null].filter(Boolean).join(' · ') : undefined} onClose={onClose}
      footer={x && <>
        <Button variant="ghost" icon={<Pencil className="h-4 w-4" />} onClick={() => onEdit(x)}>{t('common.edit')}</Button>
        <Button variant="ghost" icon={<Printer className="h-4 w-4" />} onClick={() => window.print()}>{t('common.print')}</Button>
        <Button variant="secondary" icon={<Undo2 className="h-4 w-4" />} onClick={() => setModal('return')}>{t('purchases.return_goods')}</Button>
        <Button variant="secondary" icon={<ReceiptText className="h-4 w-4" />} onClick={() => setModal('credit')}>{t('purchases.credit_add')}</Button>
        <Button icon={<HandCoins className="h-4 w-4" />} disabled={Number(x.balance) <= 0} onClick={() => setModal('pay')}>{t('purchases.pay')}</Button>
      </>}>
      {st.error ? <Refused error={st.error} /> : !d ? <Spinner /> : (
        <div className="space-y-5">
          <div className="grid gap-3 sm:grid-cols-3">
            <Stat tone="brand" label={t('purchases.owed')} value={money(x.balance)} />
            <Stat label={t('purchases.state_overdue')} value={money(d.overdue)} />
            <Stat label={t('purchases.advance')} value={money(x.advance)} sub={t('purchases.advance_sub')} />
          </div>
          {x.note && <Note tone="brand">{x.note}</Note>}
          {Number(d.credit_left) > 0 && (
            <Note tone="ok">
              <div className="font-bold" data-credit-left>{t('purchases.credit_waiting', { amount: money(d.credit_left) })}</div>
              <div className="mt-1 text-[12.5px]">{d.credits.map((k: any) => `${t(`purchases.credit_reason_${k.reason}`)}${k.doc_no ? ` ${k.doc_no}` : ''} · ${money(k.credit_left)}`).join(' — ')}</div>
            </Note>
          )}
          {(d.open.length > 0 || Number(x.opening_due) > 0) && (
            <div>
              <h3 className="mb-2 text-[12px] font-bold uppercase tracking-wider text-mute">{t('purchases.open_invoices')}</h3>
              <div className="space-y-1.5">
                {Number(x.opening_due) > 0 && (
                  <div className="flex items-center gap-2 rounded-btn border border-line px-3 py-2 text-[13.5px]"><b>{t('purchases.old_debt')}</b><span className="num ms-auto font-bold">{money(x.opening_due)}</span></div>
                )}
                {d.open.map((o: any) => (
                  <div key={o.id} className="flex flex-wrap items-center gap-2 rounded-btn border border-line px-3 py-2 text-[13.5px]">
                    <b className="num" dir="ltr">{o.doc_no ?? t('purchases.no_doc')}</b>
                    <span className="text-body">{date(o.doc_date)}</span>
                    <span className="text-body">{t('purchases.due_on', { date: date(o.due_date) })}</span>
                    <StateBadge state={o.state} />
                    <span className="num ms-auto font-bold">{money(o.due_remaining)}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
          <div>
            <h3 className="mb-2 text-[12px] font-bold uppercase tracking-wider text-mute">{t('purchases.account')}</h3>
            {d.entries.length === 0 ? <p className="text-[13.5px] text-body">{t('purchases.no_entries')}</p> : (
              <div className="overflow-x-auto rounded-btn border border-line">
                <table className="w-full min-w-[560px]">
                  <thead><tr><th className="th">{t('common.date')}</th><th className="th">{t('purchases.entry')}</th><th className="th text-end">{t('common.amount')}</th><th className="th text-end">{t('purchases.balance_after')}</th></tr></thead>
                  <tbody>
                    {d.entries.map((l: any) => (
                      <tr key={l.id} className="row">
                        <td className="td num text-body">{date(l.created_at)}</td>
                        <td className="td">
                          <span className="font-semibold">{t(`purchases.entry_${l.kind}`)}</span>
                          {l.credit_reason && <span className="text-body"> · {t(`purchases.credit_reason_${l.credit_reason}`)}</span>}
                          {l.method && <span className="text-body"> · {t(`purchases.method_${l.method}`)}</span>}
                          {(l.doc_no || l.cheque_no) && <span className="num text-body" dir="ltr"> · {l.doc_no ?? l.cheque_no}</span>}
                          {l.note && l.note !== l.doc_no && <span className="text-[12px] text-mute"> · {l.note}</span>}
                        </td>
                        <td className={cx('td num text-end font-bold', l.amount < 0 ? 'text-ok' : 'text-ink')}>{'‎'}{l.amount > 0 ? '+' : '−'} {money(Math.abs(l.amount), false)}</td>
                        <td className="td num text-end text-body">{money(l.balance_after, false)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}
      {d && x && <PrintCopy sheet><StatementSheet d={d} shop={s.m.org_name} /></PrintCopy>}
      {modal === 'pay' && x && <PayModal supplierId={x.id} onClose={() => setModal(null)} onDone={done} />}
      {modal === 'return' && x && <ReturnModal supplierId={x.id} onClose={() => setModal(null)} onDone={done} />}
      {modal === 'credit' && x && <CreditModal supplier={x} onClose={() => setModal(null)} onDone={done} />}
    </Modal>
  )
}

/** The supplier's account on an A4 sheet: who, which days, each line with the balance after it, and what is owed. */
function StatementSheet({ d, shop }: { d: any; shop: string }) {
  const { t, money, date, lang } = useI18n()
  const x = d.supplier
  const lines: any[] = d.entries
  const first = lines[0]
  const before = first ? Number(first.balance_after) - Number(first.amount) : 0
  const from = first ? String(first.created_at).slice(0, 10) : d.today
  return (
    <div dir={lang === 'ar' ? 'rtl' : 'ltr'} className="bg-white p-[12mm] text-[10.5pt] text-ink">
      <div className="flex items-start justify-between gap-6 border-b-2 border-ink pb-3">
        <div>
          <div className="text-[15pt] font-extrabold">{shop}</div>
          <div className="mt-1 text-[12pt] font-bold">{t('purchases.statement_title')}</div>
          <div className="text-[10pt]">{t('purchases.statement_period', { from: date(from), to: date(d.today) })}</div>
        </div>
        <div className="text-end">
          <div className="text-[12pt] font-extrabold">{x.name}</div>
          {[x.phone, x.city].filter(Boolean).map((v: string) => <div key={v} className="text-[10pt]">{v}</div>)}
          {x.ice && <div className="text-[10pt]">{t('purchases.ice_line', { ice: x.ice })}</div>}
        </div>
      </div>
      <table className="mt-4 w-full border-collapse text-[10pt]">
        <thead>
          <tr className="border-b border-ink text-start">
            <th className="py-1.5 text-start">{t('common.date')}</th>
            <th className="py-1.5 text-start">{t('purchases.entry')}</th>
            <th className="py-1.5 text-end">{t('common.amount')}</th>
            <th className="py-1.5 text-end">{t('purchases.balance_after')}</th>
          </tr>
        </thead>
        <tbody>
          {first && before !== 0 && (
            <tr className="border-b border-line">
              <td className="py-1" />
              <td className="py-1 italic">{t('purchases.statement_before')}</td>
              <td className="py-1" />
              <td className="num py-1 text-end">{money(before, false)}</td>
            </tr>
          )}
          {lines.map((l) => (
            <tr key={l.id} className="border-b border-line">
              <td className="num py-1">{date(l.created_at)}</td>
              <td className="py-1">
                {t(`purchases.entry_${l.kind}`)}
                {l.credit_reason && <> · {t(`purchases.credit_reason_${l.credit_reason}`)}</>}
                {l.method && <> · {t(`purchases.method_${l.method}`)}</>}
                {(l.doc_no || l.cheque_no) && <span dir="ltr"> · {l.doc_no ?? l.cheque_no}</span>}
              </td>
              <td className="num py-1 text-end">{'‎'}{l.amount > 0 ? '+' : '−'} {money(Math.abs(l.amount), false)}</td>
              <td className="num py-1 text-end">{money(l.balance_after, false)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {lines.length === 0 && <p className="mt-3">{t('purchases.no_entries')}</p>}
      <div className="mt-4 flex justify-end">
        <div className="min-w-[60mm] border-2 border-ink px-3 py-2 text-end">
          <div className="text-[9.5pt]">{t('purchases.statement_total')}</div>
          <div className="num text-[14pt] font-extrabold">{money(x.balance)}</div>
        </div>
      </div>
      <div className="mt-6 text-[9pt] text-mute">{t('purchases.statement_printed', { date: date(d.today) })}</div>
    </div>
  )
}

function SupplierForm({ supplier, onClose, onSaved }: { supplier: any; onClose: () => void; onSaved: () => void }) {
  const { t } = useI18n()
  const s = useSession()
  const { busy, run } = useAction()
  const isNew = !supplier.id
  const [f, setF] = useState({
    name: supplier.name ?? '', phone: supplier.phone ?? '', city: supplier.city ?? '', ice: supplier.ice ?? '', note: supplier.note ?? '',
    opening: '', active: supplier.is_active ?? true,
  })
  const set = (k: 'name' | 'phone' | 'city' | 'ice' | 'note' | 'opening') => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value })
  const opening = num(f.opening)
  const badOpening = f.opening.trim() !== '' && (opening === null || opening < 0)
  return (
    <Modal title={isNew ? t('purchases.add_supplier') : t('purchases.edit_supplier')} onClose={onClose}
      footer={<>
        <Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
        <Button busy={busy} disabled={f.name.trim().length < 2 || badOpening} onClick={() => run(async () => {
          await rpc('upsert_supplier', { p_org: s.org, p_supplier: {
            id: supplier.id, name: f.name, phone: f.phone, city: f.city, ice: f.ice, note: f.note,
            ...(isNew ? { opening_balance: opening ?? 0 } : { is_active: f.active }),
          } })
          onSaved()
        }, t('common.saved'))}>{t('common.save')}</Button>
      </>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t('purchases.supplier_name')} className="sm:col-span-2"><input className="input" autoFocus value={f.name} onChange={set('name')} /></Field>
        <Field label={t('common.phone')}><input className="input" dir="ltr" inputMode="tel" value={f.phone} onChange={set('phone')} /></Field>
        <Field label={t('common.city')}><input className="input" value={f.city} onChange={set('city')} /></Field>
        <Field label={t('purchases.ice')} hint={t('purchases.ice_hint')} className="sm:col-span-2"><input className="input num" dir="ltr" inputMode="numeric" value={f.ice} onChange={set('ice')} /></Field>
        {isNew && (
          <Field label={t('purchases.opening')} hint={t('purchases.opening_hint')} className="sm:col-span-2">
            <input className="input num" dir="ltr" inputMode="decimal" placeholder="0" value={f.opening} onChange={set('opening')} />
          </Field>
        )}
        <Field label={t('common.note')} className="sm:col-span-2"><input className="input" value={f.note} onChange={set('note')} /></Field>
        {!isNew && <label className="flex items-center gap-2 text-[13.5px] font-bold text-body sm:col-span-2"><Toggle on={f.active} onChange={(v) => setF({ ...f, active: v })} label={t('purchases.active')} />{t('purchases.active')}</label>}
        {badOpening && <div className="sm:col-span-2"><Note tone="bad">{t('err.bad_amount')}</Note></div>}
      </div>
    </Modal>
  )
}
