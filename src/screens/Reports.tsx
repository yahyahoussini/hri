// Rapports: the figures of a day, a week, a month, a year or any stretch of days, each against the
// period before; printed, sent by WhatsApp or e-mail, downloaded; and the reports kept so far.
// What the reader may see (margin, result, stock value) is decided by the database.
import { useRef, useState } from 'react'
import { Archive, ChevronLeft, ChevronRight } from 'lucide-react'
import { rpc } from '../lib/api'
import { useI18n } from '../lib/i18n'
import { useSession } from '../lib/session'
import { Badge, Button, Card, Note, PageHead, Refused, Seg, Spinner, useAction, useLoad } from '../ui/kit'
import Figures from './reports/Figures'
import KeptReports from './reports/Kept'
import SendBar from './reports/Send'
import { addDays, periodTitle, type Figures as F, type Kind } from './reports/text'
import { HelpButton } from '../ui/Help'

type Tab = Kind | 'kept'
type Report = F & { kind: string; today: string; can_see_profit: boolean }

const localToday = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10) }
const dateInput = 'mt-1 block rounded-btn border border-line px-2 py-1.5 text-[14px] font-normal text-ink'

export default function Reports() {
  const { t, lang, date } = useI18n()
  const s = useSession()
  const { busy, run } = useAction()
  const [tab, setTab] = useState<Tab>('day')
  const [day, setDay] = useState<string | null>(null)                 // a day inside the period shown; null: the running one
  const today = useRef(localToday())
  const [range, setRange] = useState(() => ({ from: addDays(today.current, -6), to: today.current }))
  const rangeOk = range.from !== '' && range.to !== '' && range.from <= range.to

  const rep = useLoad<Report | null>(() => {
    if (tab === 'kept') return Promise.resolve(null)
    if (tab === 'range') return rangeOk ? rpc<Report>('period_report_range', { p_org: s.org, p_from: range.from, p_to: range.to }) : Promise.resolve(null)
    return rpc<Report>('period_report', { p_org: s.org, p_kind: tab, p_day: day })
  }, [s.org, tab, day, range.from, range.to])
  const f = rep.data
  if (f?.today) today.current = f.today

  const tabs: Array<{ value: Tab; label: string }> = [
    ...(['day', 'week', 'month', 'year', 'range'] as const).map((k) => ({ value: k as Tab, label: t(`rep.kind.${k}`) })),
    { value: 'kept', label: t('rep.tab_kept') },
  ]
  const kind: Kind = tab === 'kept' ? 'day' : tab
  // While another period loads, the one on screen stays only if it is of the same kind.
  const shown = f && f.kind === kind ? f : null

  const step = (dir: -1 | 1) => {
    if (!shown) return
    if (tab === 'range') setRange({ from: addDays(shown.from, dir * shown.days), to: addDays(shown.to, dir * shown.days) })
    else setDay(dir < 0 ? addDays(shown.from, -1) : addDays(shown.to, 1))
  }
  const keep = async () => {
    if (!shown || tab === 'range' || tab === 'kept') return
    const ok = await run(() => rpc('archive_report', { p_org: s.org, p_kind: tab, p_day: shown.from }), t('rep.kept_ok'))
    if (ok) rep.reload()
  }

  return (
    <div>
      <PageHead kicker={t('nav.group.steer')} title={t('nav.reports')} sub={t('rep.sub')} help={<HelpButton id="reports" />} actions={<Seg className="max-w-full overflow-x-auto" value={tab} onChange={(v) => { setTab(v); setDay(null) }} options={tabs} />} />

      {tab === 'kept' ? <KeptReports /> : (
        <>
          <Card className="mb-4 p-3">
            <div className="flex items-center gap-2">
              <button type="button" onClick={() => step(-1)} disabled={!shown} aria-label={t('rep.prev')}
                className="rounded-btn border border-line p-2 text-ink hover:bg-panel disabled:opacity-40"><ChevronLeft className="h-4 w-4 rtl:rotate-180" /></button>
              <div className="min-w-0 flex-1 text-center">
                <div className="truncate text-[16px] font-extrabold text-ink">{shown ? periodTitle(lang, kind, shown.from, shown.to) : '…'}</div>
                {shown && <div className="text-[12px] text-mute">{shown.previous.from === shown.previous.to
                  ? t('rep.compared_with_day', { day: date(shown.previous.from) })
                  : t('rep.compared_with', { from: date(shown.previous.from), to: date(shown.previous.to) })}</div>}
              </div>
              <button type="button" onClick={() => step(1)} disabled={!shown || shown.to >= shown.today} aria-label={t('rep.next')}
                className="rounded-btn border border-line p-2 text-ink hover:bg-panel disabled:opacity-40"><ChevronRight className="h-4 w-4 rtl:rotate-180" /></button>
            </div>
            <div className="mt-3 flex flex-wrap items-end justify-between gap-3 border-t border-line pt-3">
              {tab === 'range' ? (
                <div className="flex flex-wrap items-end gap-2">
                  <label className="text-[12.5px] font-bold text-ink">{t('rep.from')}
                    <input type="date" value={range.from} max={today.current} onChange={(e) => setRange((r) => ({ ...r, from: e.target.value }))} className={dateInput} />
                  </label>
                  <label className="text-[12.5px] font-bold text-ink">{t('rep.to')}
                    <input type="date" value={range.to} max={today.current} onChange={(e) => setRange((r) => ({ ...r, to: e.target.value }))} className={dateInput} />
                  </label>
                </div>
              ) : (
                <label className="text-[12.5px] font-bold text-ink">{t('rep.go_to')}
                  <input type="date" value={shown?.from ?? ''} max={today.current} onChange={(e) => { if (e.target.value) setDay(e.target.value) }} className={dateInput} />
                </label>
              )}
              <div className="flex flex-wrap items-center gap-2">
                {shown?.running && <Badge tone="warn">{t('rep.running_short')}</Badge>}
                {tab !== 'range' && shown?.kept && <Badge tone="ok">{t('rep.kept_badge', { date: date(shown.kept.made_at) })}</Badge>}
                {tab !== 'range' && shown && s.can('reports.periods') && (
                  <Button size="sm" variant="soft" busy={busy} icon={<Archive className="h-4 w-4" />} onClick={keep}>{shown.kept ? t('rep.keep_again') : t('rep.keep')}</Button>
                )}
              </div>
            </div>
          </Card>

          {tab === 'range' && !rangeOk && <div className="mb-4"><Note tone="warn">{t('rep.range_bad')}</Note></div>}
          {rep.error ? <Card><Refused error={rep.error} /></Card> : !shown ? (tab === 'range' && !rangeOk ? null : <Spinner />) : (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <SendBar f={shown} kind={kind} />
                {!shown.can_see_profit && <span className="text-[12.5px] text-mute">{t('rep.no_profit')}</span>}
              </div>
              <Figures f={shown} kind={kind} />
            </div>
          )}
        </>
      )}
    </div>
  )
}
