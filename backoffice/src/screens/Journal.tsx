// The journal: everything that was done, by whom and when. Nothing is ever removed from it.
import { useState } from 'react'
import { Search } from 'lucide-react'
import { useI18n } from '../../../src/lib/i18n'
import { Button, Card, Empty, PageHead, Refused, Spinner, useLoad } from '../../../src/ui/kit'
import { useBo, type Row } from '../ui/bits'

export const FAMILIES = ['account', 'client', 'contract', 'charge', 'payment', 'renewal', 'licence', 'device', 'consent', 'backup', 'key', 'settings', 'export', 'stoplist', 'demo', 'offer', 'message', 'activation', 'link', 'shop', 'pay', 'report'] as const

const REASONS = ['new', 'renew', 'change', 'move']

/** A few words from what was recorded with the line. */
function useDetail() {
  const { t, money, date } = useI18n()
  return (action: string, d: Row | null | undefined): string => {
    if (!d) return ''
    const out: string[] = []
    if (d.id) out.push(String(d.id))
    if (d.receipt_no) out.push(String(d.receipt_no))
    if (d.amount !== undefined && d.amount !== null) out.push(money(Number(d.amount)))
    if (d.code) out.push(String(d.code))
    if (d.file) out.push(String(d.file))
    if (d.until) out.push(t('bo.common.until', { date: date(d.until) }))
    if (d.how && action === 'licence.sent') out.push(t(`bo.sent.${d.how}`))
    if (d.kind && action === 'message.sent') out.push(`${t(`bo.tplname.${d.kind}`)} · ${t(`bo.sent.${d.how}`)}`)
    if (d.ref) out.push(String(d.ref))
    if (d.reason) out.push(action === 'licence.stopped' ? t(`bo.stop.${d.reason}`) : action === 'licence.made' && REASONS.includes(String(d.reason)) ? t(`bo.reason.${d.reason}`) : String(d.reason))
    return out.join(' · ')
  }
}

export function JournalLines({ lines }: { lines: Row[] }) {
  const { t, date } = useI18n()
  const s = useBo()
  const detail = useDetail()
  if (lines.length === 0) return <Empty title={t('bo.journal.empty')} />
  return (
    <ul className="divide-y divide-line">
      {lines.map((j) => (
        <li key={j.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 py-2 text-[13.5px]">
          <span className="num w-[120px] shrink-0 text-[12.5px] text-mute">{date(j.at, true)}</span>
          <span className="min-w-0 flex-1">
            <span className="font-bold text-ink">{t(`bo.act.${j.action}`)}</span>
            {j.client_name && j.client_id && <> · <button type="button" className="font-semibold text-brand hover:underline" onClick={() => s.go('client', j.client_id)}>{j.client_name}</button></>}
            {j.client_name && !j.client_id && <span className="text-body"> · {j.client_name}</span>}
            {detail(j.action, j.data) && <span className="text-body"> · {detail(j.action, j.data)}</span>}
          </span>
          <span className="text-[12.5px] text-mute">{j.actor_name ?? ''}</span>
        </li>
      ))}
    </ul>
  )
}

export function Journal() {
  const { t } = useI18n()
  const s = useBo()
  const [family, setFamily] = useState('')
  const [q, setQ] = useState('')
  const [limit, setLimit] = useState(200)
  const r = useLoad(() => s.api<Row>('bo_journal', { p_filter: { family, q, limit } }), [family, q, limit])
  return (
    <div>
      <PageHead kicker={t('bo.nav.journal')} title={t('bo.journal.title')} sub={t('bo.journal.sub')} />
      <Card className="mb-4 flex flex-wrap items-center gap-2 p-3">
        <div className="relative min-w-[200px] flex-1">
          <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-mute" />
          <input className="input ps-9" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('bo.journal.search')} aria-label={t('bo.journal.search')} />
        </div>
        <select className="input w-auto" aria-label={t('bo.journal.family')} value={family} onChange={(e) => setFamily(e.target.value)}>
          <option value="">{t('bo.journal.family')}</option>
          {FAMILIES.map((f) => <option key={f} value={f}>{t(`bo.family.${f}`)}</option>)}
        </select>
      </Card>
      {r.error ? <Refused error={r.error} /> : !r.data ? <Spinner /> : (
        <Card className="p-4">
          <div className="mb-2 text-[12.5px] text-mute">{t('bo.journal.total', { n: r.data.total })}</div>
          <JournalLines lines={r.data.lines} />
          {r.data.lines.length >= limit && limit < 1000 && <div className="mt-3"><Button variant="secondary" onClick={() => setLimit(1000)}>{t('bo.journal.more')}</Button></div>}
        </Card>
      )}
    </div>
  )
}
