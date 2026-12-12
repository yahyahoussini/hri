// The till's small dialogs: the weight of a loose product, putting the ticket on hold under a
// name, and the list of tickets on hold (take one back, delete one). Each works by keyboard:
// Enter confirms, Esc closes, 1 to 9 take a ticket back.
import { useEffect, useRef, useState } from 'react'
import { PauseCircle, RotateCcw, Scale, Trash2 } from 'lucide-react'
import { rpc } from '../../lib/api'
import { useI18n } from '../../lib/i18n'
import { useSession } from '../../lib/session'
import type { CatalogProduct } from '../../lib/types'
import { Button, Empty, Field, Modal, Note, Refused, Spinner, useAction, useLoad } from '../../ui/kit'
import { useKeys } from './keys'
import { Keycap } from './PayModal'

const r3 = (n: number) => Math.round((n + Number.EPSILON) * 1000) / 1000

/**
 * A product sold by weight: how many kilos are on the scale? Or, the customer's way, how much money's worth
 * ("10 DH de lentilles"): the weight is worked out to the gram and both are shown.
 */
export function WeightDialog({ product, price, onClose, onOk }: { product: CatalogProduct; price: number; onClose: () => void; onOk: (kg: number) => void }) {
  const { t, money, nm, qty } = useI18n()
  const root = useRef<HTMLDivElement>(null)
  const [text, setText] = useState('')
  const [amount, setAmount] = useState('')
  const typed = (s: string) => Number(s.replace(',', '.').replace(/\s/g, '')) || 0
  const byAmount = amount.trim() !== ''
  const kg = byAmount ? (price > 0 ? r3(typed(amount) / price) : 0) : r3(typed(text))
  const ok = kg > 0 && kg <= 9999
  const confirm = () => { if (ok) onOk(kg) }
  useKeys({ Enter: confirm }, { inside: root })
  return (
    <Modal title={nm(product)} sub={t('till.weight_sub', { price: money(price) })} onClose={onClose}
      footer={<>
        <Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
        <Button arrow disabled={!ok} onClick={confirm}>{t('till.weight_add')}<Keycap k="↵" /></Button>
      </>}>
      <div ref={root} className="space-y-3">
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('till.weight')}>
            <span className="relative block">
              <Scale className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-mute" />
              <input className="input num ps-9 text-[22px] font-extrabold" dir="ltr" inputMode="decimal" autoFocus placeholder="0,000" aria-label={t('till.weight')}
                value={byAmount ? (ok ? String(kg).replace('.', ',') : '') : text} onChange={(e) => { setAmount(''); setText(e.target.value) }} />
            </span>
          </Field>
          <Field label={t('till.weight_amount')}>
            <input className="input num text-[22px] font-extrabold" dir="ltr" inputMode="decimal" placeholder="0" aria-label={t('till.weight_amount')}
              value={amount} onChange={(e) => setAmount(e.target.value)} />
          </Field>
        </div>
        <div className="flex items-baseline justify-between rounded-btn border border-line px-3 py-2 text-[14px]">
          <span className="text-body">{ok ? t('till.weight_both', { kg: qty(kg), unit: t('unit.kg') }) : t('ticket.total')}</span>
          <span className="num text-[18px] font-extrabold text-ink">{money(Math.round(kg * price * 100) / 100)}</span>
        </div>
      </div>
    </Modal>
  )
}

/** Puts the ticket aside under a name the cashier will recognise. */
export function HoldDialog({ suggestion, lines, total, busy, onClose, onHold }: { suggestion: string; lines: number; total: number; busy: boolean; onClose: () => void; onHold: (label: string) => void }) {
  const { t, money } = useI18n()
  const root = useRef<HTMLDivElement>(null)
  const [label, setLabel] = useState(suggestion)
  const confirm = () => { if (!busy) onHold(label.trim()) }
  useKeys({ Enter: confirm }, { inside: root })
  return (
    <Modal title={t('held.hold_title')} sub={t('held.hold_sub')} onClose={onClose}
      footer={<>
        <Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
        <Button busy={busy} icon={<PauseCircle className="h-4 w-4" />} onClick={confirm}>{t('held.hold_confirm')}<Keycap k="↵" /></Button>
      </>}>
      <div ref={root} className="space-y-3">
        <Field label={t('held.name')} hint={t('held.name_hint')}>
          <input className="input" autoFocus maxLength={60} value={label} onFocus={(e) => e.target.select()} onChange={(e) => setLabel(e.target.value)} />
        </Field>
        <div className="flex items-baseline justify-between rounded-btn border border-line px-3 py-2 text-[14px]">
          <span className="text-body">{t('held.lines', { n: lines })}</span>
          <span className="num text-[16px] font-extrabold text-ink">{money(total)}</span>
        </div>
      </div>
    </Modal>
  )
}

/** The tickets waiting on this till. */
export function HeldList({ registerId, canTake, onClose, onTake, onChanged }: { registerId: string; canTake: boolean; onClose: () => void; onTake: (id: string) => Promise<unknown>; onChanged: () => void }) {
  const { t, money, time } = useI18n()
  const s = useSession()
  const root = useRef<HTMLDivElement>(null)
  const { busy, run } = useAction()
  const [del, setDel] = useState<string | null>(null)
  const list = useLoad(() => rpc('list_held_tickets', { p_org: s.org, p_register: registerId }), [s.org, registerId])
  const rows: any[] = list.data ?? []
  const take = (id: string) => { if (canTake && !busy) run(() => onTake(id)) }
  const remove = (id: string) => run(async () => {
    await rpc('delete_held_ticket', { p_org: s.org, p_id: id })
    setDel(null)
    list.reload()
    onChanged()
  }, t('held.deleted'))
  // A digit waits a moment before it acts: a barcode scanner also types digits, and the next key
  // (or its final Enter) cancels the wait, so a scan never takes a ticket back by mistake.
  const pending = useRef<number | null>(null)
  const gap = useRef(Infinity)                     // ms since the key before this one
  useEffect(() => {
    let last = 0
    const cancel = () => {
      const now = Date.now()
      gap.current = last ? now - last : Infinity
      last = now
      if (pending.current !== null) { clearTimeout(pending.current); pending.current = null }
    }
    window.addEventListener('keydown', cancel, true)
    return () => { window.removeEventListener('keydown', cancel, true); cancel() }
  }, [])
  const keys: Record<string, () => void> = { Enter: () => { if (rows[0] && gap.current > 60) take(rows[0].id) } }
  rows.slice(0, 9).forEach((r, i) => { keys[String(i + 1)] = () => { pending.current = window.setTimeout(() => { pending.current = null; take(r.id) }, 90) } })
  useKeys(keys, { inside: root })
  return (
    <Modal title={t('held.title')} sub={t('held.sub')} onClose={onClose}>
      <div ref={root} className="space-y-3">
        {!canTake && rows.length > 0 && <Note tone="warn">{t('held.finish_first')}</Note>}
        {list.error ? <Refused error={list.error} /> : list.loading && !list.data ? <Spinner /> : rows.length === 0 ? (
          <Empty icon={<PauseCircle className="h-5 w-5" />} title={t('held.none')} sub={t('held.none_sub')} />
        ) : (
          <ul className="space-y-2">
            {rows.map((r, i) => (
              <li key={r.id} className="rounded-btn border border-line p-3">
                <div className="flex flex-wrap items-center gap-2">
                  {i < 9 && <kbd aria-hidden className="keycap">{i + 1}</kbd>}
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[14.5px] font-extrabold text-ink">{r.label}</div>
                    <div className="text-[12.5px] text-body">
                      {t('held.lines', { n: r.line_count })} · <span className="num">{time(r.created_at)}</span>{r.created_by_name ? ` · ${r.created_by_name}` : ''}
                    </div>
                  </div>
                  <div className="num text-[15px] font-extrabold text-ink">{money(r.total)}</div>
                </div>
                {del === r.id ? (
                  <div className="mt-2 flex flex-wrap items-center justify-end gap-2">
                    <span className="me-auto text-[13px] font-bold text-bad">{t('held.delete_ask')}</span>
                    <Button size="sm" variant="ghost" onClick={() => setDel(null)}>{t('common.back')}</Button>
                    <Button size="sm" variant="danger" busy={busy} onClick={() => remove(r.id)}>{t('held.delete_confirm')}</Button>
                  </div>
                ) : (
                  <div className="mt-2 flex flex-wrap justify-end gap-2">
                    <Button size="sm" variant="ghost" icon={<Trash2 className="h-4 w-4" />} onClick={() => setDel(r.id)}>{t('held.delete')}</Button>
                    <Button size="sm" disabled={!canTake} busy={busy} icon={<RotateCcw className="h-4 w-4" />} onClick={() => take(r.id)}>{t('held.take')}</Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </Modal>
  )
}
