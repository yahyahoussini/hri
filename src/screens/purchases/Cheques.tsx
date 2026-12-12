// Cheques and effets given to suppliers, followed until the bank has paid them.
import { useState } from 'react'
import { Ban, Check, FileWarning, Landmark } from 'lucide-react'
import { rpc } from '../../lib/api'
import { useI18n } from '../../lib/i18n'
import { useSession } from '../../lib/session'
import { Badge, Button, Card, Empty, Field, Modal, Note, Refused, Spinner, Stat, cx, useAction, useLoad } from '../../ui/kit'
import { DueText, daysBetween, isoDay } from './shared'

type Status = 'holding' | 'cleared' | 'bounced' | 'cancelled'
const TONE: Record<Status, 'brand' | 'ok' | 'bad' | 'neutral'> = { holding: 'brand', cleared: 'ok', bounced: 'bad', cancelled: 'neutral' }

export function ChequesTab({ version, onChanged }: { version: number; onChanged: () => void }) {
  const { t, money, date } = useI18n()
  const s = useSession()
  const { busy, run } = useAction()
  const [status, setStatus] = useState<'' | Status>('holding')
  const list = useLoad(() => rpc('list_cheques', { p_org: s.org, p_status: status || null, p_direction: 'issued' }), [s.org, status, version])
  const [ask, setAsk] = useState<{ c: any; to: 'bounced' | 'cancelled' } | null>(null)
  const rows: any[] = list.data ?? []
  const today = isoDay()
  const holding = rows.filter((c) => c.status === 'holding')
  const week = holding.filter((c) => daysBetween(today, c.due_date) <= 7)
  const mark = (c: any, to: Status) => run(async () => {
    await rpc('set_cheque_status', { p_org: s.org, p_cheque: c.id, p_status: to })
    setAsk(null)
    list.reload()
    onChanged()
  }, t(`purchases.cheque_marked_${to}`))
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <Stat tone="brand" label={t('purchases.cheques_out')} value={money(holding.reduce((n, c) => n + Number(c.amount), 0))} sub={t('purchases.n_cheques', { n: holding.length })} />
        <Stat label={t('purchases.cheques_week')} value={money(week.reduce((n, c) => n + Number(c.amount), 0))} sub={t('purchases.cheques_week_sub')} />
      </div>
      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-end gap-3 border-b border-line p-3">
          <Field label={t('purchases.state')} className="min-w-[200px]">
            <select className="input" value={status} onChange={(e) => setStatus(e.target.value as '' | Status)}>
              <option value="">{t('common.all')}</option>
              {(['holding', 'cleared', 'bounced', 'cancelled'] as Status[]).map((x) => <option key={x} value={x}>{t(`purchases.cheque_status_${x}`)}</option>)}
            </select>
          </Field>
          <p className="pb-2.5 text-[13px] text-body">{t('purchases.cheques_hint')}</p>
        </div>
        {list.error ? <Refused error={list.error} /> : list.loading && !list.data ? <Spinner /> : rows.length === 0 ? (
          <Empty icon={<Landmark className="h-5 w-5" />} title={t('purchases.no_cheques')} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px]">
              <thead><tr>
                <th className="th">{t('cheque.due')}</th><th className="th">{t('purchases.supplier')}</th><th className="th">{t('cheque.number')}</th>
                <th className="th text-end">{t('common.amount')}</th><th className="th">{t('purchases.state')}</th><th className="th" />
              </tr></thead>
              <tbody>
                {rows.map((c) => (
                  <tr key={c.id} className="row">
                    <td className="td"><div className="num text-body">{date(c.due_date)}</div>{c.status === 'holding' && <DueText days={daysBetween(today, c.due_date)} />}</td>
                    <td className="td font-semibold">{c.supplier_name ?? '—'}</td>
                    <td className="td"><Badge>{t(`purchases.kind_${c.kind}`)}</Badge> <span className="num" dir="ltr">{c.number}</span>{c.bank && <div className="text-[12px] text-body">{c.bank}</div>}</td>
                    <td className="td num text-end text-[15px] font-extrabold">{money(c.amount, false)}</td>
                    <td className="td"><Badge tone={TONE[c.status as Status] ?? 'neutral'}>{t(`purchases.cheque_status_${c.status}`)}</Badge></td>
                    <td className="td">
                      {c.status === 'holding' && (
                        <div className="flex flex-wrap justify-end gap-1.5">
                          <Button size="sm" variant="soft" icon={<Check className="h-4 w-4" />} busy={busy} onClick={() => mark(c, 'cleared')}>{t('purchases.mark_cleared')}</Button>
                          <Button size="sm" variant="ghost" icon={<FileWarning className="h-4 w-4" />} onClick={() => setAsk({ c, to: 'bounced' })}>{t('purchases.mark_bounced')}</Button>
                          <Button size="sm" variant="ghost" icon={<Ban className="h-4 w-4" />} onClick={() => setAsk({ c, to: 'cancelled' })}>{t('purchases.mark_cancelled')}</Button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      {ask && (
        <Modal title={ask.to === 'bounced' ? t('purchases.bounce_title') : t('purchases.cancel_title')}
          sub={`${ask.c.supplier_name ?? ''} · ${ask.c.number} · ${money(ask.c.amount)}`} onClose={() => setAsk(null)}
          footer={<>
            <Button variant="ghost" onClick={() => setAsk(null)}>{t('common.back')}</Button>
            <Button variant="danger" busy={busy} onClick={() => mark(ask.c, ask.to)}>{ask.to === 'bounced' ? t('purchases.mark_bounced') : t('purchases.mark_cancelled')}</Button>
          </>}>
          <div className={cx('space-y-2')}><Note tone="warn">{t('purchases.unpay_note', { amount: money(ask.c.amount) })}</Note></div>
        </Modal>
      )}
    </div>
  )
}
