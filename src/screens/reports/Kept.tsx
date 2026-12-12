// The reports kept once their period was over (and those kept by hand), newest first.
import { useState } from 'react'
import { Archive } from 'lucide-react'
import { rpc } from '../../lib/api'
import { useI18n } from '../../lib/i18n'
import { useSession } from '../../lib/session'
import { Badge, Card, Empty, Modal, Refused, Spinner, useLoad } from '../../ui/kit'
import Figures from './Figures'
import SendBar, { type OutLine } from './Send'
import { periodTitle, type Figures as F, type Kind } from './text'

interface Kept {
  id: string; kind: Kind; period_start: string; period_end: string; made_at: string; made_how: 'auto' | 'manual'; final: boolean
  sales_total: number | null; tickets: number | null; margin: number | null; result: number | null
  sending: Array<{ channel: 'email' | 'whatsapp'; status: 'pending' | 'sent' | 'failed'; sent_at: string | null }>
}
interface Opened {
  id: string; kind: Kind; period_start: string; period_end: string; made_at: string; made_how: 'auto' | 'manual'; final: boolean
  figures: F
  sending: Array<OutLine & { status: string; to: string; tries: number; sent_at: string | null }>
}

export function Sending({ lines }: { lines: Array<{ channel: string; status: string }> }) {
  const { t } = useI18n()
  if (!lines.length) return <span className="text-mute">—</span>
  return (
    <span className="flex flex-wrap gap-1">
      {lines.map((l) => (
        <Badge key={l.channel} tone={l.status === 'sent' ? 'ok' : l.status === 'failed' ? 'bad' : 'warn'}>
          {t(`rep.channel.${l.channel}`)} · {t(`rep.status.${l.status}`)}
        </Badge>
      ))}
    </span>
  )
}

export default function KeptReports() {
  const { t, money, lang } = useI18n()
  const s = useSession()
  const list = useLoad(() => rpc<Kept[]>('list_reports', { p_org: s.org, p_limit: 120 }), [s.org])
  const [open, setOpen] = useState<string | null>(null)
  if (list.error) return <Card><Refused error={list.error} /></Card>
  if (!list.data) return <Spinner />
  const rows = list.data
  const profit = rows.some((r) => r.margin !== null)
  const whole = rows.some((r) => r.sales_total !== null)
  return (
    <Card className="overflow-hidden">
      {rows.length === 0 ? <Empty icon={<Archive className="h-5 w-5" />} title={t('rep.kept_none')} sub={t('rep.kept_none_sub')} /> : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-[13.5px]">
            <thead>
              <tr className="border-b border-line text-[11.5px] uppercase tracking-wider text-mute">
                <th className="px-4 py-2.5 text-start font-bold">{t('rep.col.period')}</th>
                <th className="px-4 py-2.5 text-start font-bold">{t('rep.col.kind')}</th>
                {whole && <th className="px-4 py-2.5 text-end font-bold">{t('rep.line.sales')}</th>}
                {whole && <th className="px-4 py-2.5 text-end font-bold">{t('rep.line.tickets')}</th>}
                {profit && <th className="px-4 py-2.5 text-end font-bold">{t('rep.line.result')}</th>}
                <th className="px-4 py-2.5 text-start font-bold">{t('rep.col.sending')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {rows.map((r) => (
                <tr key={r.id} className="cursor-pointer hover:bg-panel/60" onClick={() => setOpen(r.id)}>
                  <td className="px-4 py-2.5 font-bold text-ink">
                    {periodTitle(lang, r.kind, r.period_start, r.period_end)}
                    {!r.final && <Badge tone="warn" className="ms-2">{t('rep.not_final')}</Badge>}
                  </td>
                  <td className="px-4 py-2.5"><Badge tone={r.kind === 'day' ? 'neutral' : 'brand'}>{t(`rep.kind.${r.kind}`)}</Badge></td>
                  {whole && <td className="num px-4 py-2.5 text-end font-bold">{r.sales_total === null ? '—' : money(r.sales_total)}</td>}
                  {whole && <td className="num px-4 py-2.5 text-end">{r.tickets ?? '—'}</td>}
                  {profit && <td className="num px-4 py-2.5 text-end">{r.result === null ? '—' : money(r.result)}</td>}
                  <td className="px-4 py-2.5"><Sending lines={r.sending} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {open && <OpenReport id={open} onClose={() => setOpen(null)} onSent={list.reload} />}
    </Card>
  )
}

function OpenReport({ id, onClose, onSent }: { id: string; onClose: () => void; onSent: () => void }) {
  const { t, lang, date } = useI18n()
  const s = useSession()
  const r = useLoad(() => rpc<Opened>('get_report', { p_org: s.org, p_id: id }), [s.org, id])
  const d = r.data
  return (
    <Modal wide onClose={onClose}
      title={d ? periodTitle(lang, d.kind, d.period_start, d.period_end) : t('nav.reports')}
      sub={d ? t('rep.kept_on', { date: date(d.made_at, true), how: t(`rep.how.${d.made_how}`) }) : undefined}>
      {r.error ? <Refused error={r.error} /> : !d ? <Spinner /> : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <SendBar f={d.figures} kind={d.kind} lines={d.sending} onSent={() => { r.reload(); onSent() }} />
            <Sending lines={d.sending} />
          </div>
          <Figures f={d.figures} showHours={d.kind === 'day'} />
        </div>
      )}
    </Modal>
  )
}
