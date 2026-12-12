// Keeps the reports that are due (at start, every 5 minutes and when the window comes back) and,
// when one is waiting to be sent, shows a small bar to send it by WhatsApp or e-mail, or to see it.
// "Later" hides the bar until the program is opened again. In a narrow window the bar keeps to one line,
// each way of sending an icon button. Mounted once in the frame; renders nothing when there is nothing to say.
import { useCallback, useEffect, useRef, useState } from 'react'
import { Eye, FileBarChart, Mail, MessageCircle, X } from 'lucide-react'
import { rpc } from '../../lib/api'
import { useI18n } from '../../lib/i18n'
import { useSession } from '../../lib/session'
import { linkButton, markSent } from './Send'
import { mailLink, periodTitle, reportText, waLink, type Figures, type Kind } from './text'

interface Pending {
  report_id: string; kind: Exclude<Kind, 'range'>; period_start: string; period_end: string
  figures: Figures
  lines: Array<{ outbox_id: string; channel: 'email' | 'whatsapp'; to: string; status: string; tries: number; last_error: string | null }>
}

const EVERY = 5 * 60_000
/** Set by "Later": the bar stays away until the program is opened again (a new session of the window). */
export const LATER_KEY = 'hri.reports.later'
const laterSet = () => { try { return sessionStorage.getItem(LATER_KEY) === '1' } catch { return false } }
/** A report of yesterday or today is "ready"; an older one is "waiting to be sent". */
export const isFresh = (periodEnd: string, yesterday: string) => periodEnd >= yesterday
/**
 * The bar's first words. A day's report names its day: today's is "the day's report", yesterday's "yesterday's
 * report", an older one gives its date. A week's, month's or year's report is "ready" while fresh, and an older
 * one "waits to be sent".
 */
export function readyHead(kind: string, day: string, today: string, t: (k: string, v?: Record<string, string | number>) => string,
  date: (iso: string) => string, fresh: boolean): string {
  if (kind === 'day') {
    if (day >= today) return t('watch.ready.day')
    const y = new Date(`${today}T12:00:00Z`); y.setUTCDate(y.getUTCDate() - 1)
    if (day === y.toISOString().slice(0, 10)) return t('watch.ready_yesterday')
    return t('watch.ready_on', { date: date(`${day}T12:00:00`) })
  }
  return fresh ? t(`watch.ready.${kind}`) : t('watch.waiting')
}
const localDay = (shift: number) => { const d = new Date(Date.now() + shift * 86400000); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10) }

export function ReportsWatcher({ quiet = false }: { quiet?: boolean } = {}) {
  const { t, lang, date } = useI18n()
  const s = useSession()
  const on = s.can('reports.view') && s.has('reports')
  const periods = s.can('reports.periods')
  const [waiting, setWaiting] = useState<Pending[]>([])
  const [later, setLater] = useState(laterSet)
  const running = useRef(false)
  const alive = useRef(true)

  const check = useCallback(async () => {
    if (!on || running.current) return
    running.current = true
    try {
      // A long history is caught up a batch at a time.
      for (let round = 0; round < 25; round++) {
        const r = await rpc<{ more: boolean }>('close_due_reports', { p_org: s.org })
        if (!r.more) break
      }
      const list = periods ? await rpc<Pending[]>('pending_reports', { p_org: s.org }) : []
      if (alive.current) setWaiting(list)
    } catch {
      // Nothing to show: the next round tries again.
    } finally {
      running.current = false
    }
  }, [on, periods, s.org])

  useEffect(() => {
    alive.current = true
    if (!on) return () => { alive.current = false }
    void check()
    const timer = setInterval(() => { void check() }, EVERY)
    const back = () => { if (document.visibilityState === 'visible') void check() }
    document.addEventListener('visibilitychange', back)
    return () => { alive.current = false; clearInterval(timer); document.removeEventListener('visibilitychange', back) }
  }, [on, check])

  const r = waiting[0]
  // On the till the bar stays away: a customer is waiting, and the report waits on every other screen.
  if (!on || !periods || !r || later || quiet) return null
  const shop = s.m.org_name
  const title = periodTitle(lang, r.kind, r.period_start, r.period_end)
  const wa = r.lines.find((l) => l.channel === 'whatsapp')
  const mail = r.lines.find((l) => l.channel === 'email')
  const others = waiting.length - 1
  // The newest report is "ready" while it is fresh; an older one is "waiting to be sent".
  const head = readyHead(r.kind, r.period_end, localDay(0), t, date, isFresh(r.period_end, localDay(-1)))
  const snooze = () => { try { sessionStorage.setItem(LATER_KEY, '1') } catch { /* ignore */ } setLater(true) }
  const icon = 'max-sm:h-9 max-sm:w-9 max-sm:px-0'
  const sent = (channel: 'email' | 'whatsapp') => {
    void markSent(s.org, r.lines, channel).then(() => check()).catch(() => undefined)
  }
  return (
    <div role="status" className="no-print mb-4 flex items-center gap-2 rounded-card border border-brand-lav bg-brand-tint px-3 py-2 sm:flex-wrap sm:gap-x-3 sm:gap-y-2 sm:px-4 sm:py-3">
      <FileBarChart className="h-5 w-5 shrink-0 text-brand" />
      <div className="min-w-0 flex-1">
        <div className="truncate text-[14px] font-extrabold text-ink">{head}</div>
        <div className="truncate text-[12.5px] text-body">{title}{others > 0 ? ` · ${(others === 1 ? t('watch.other_one') : t('watch.others', { n: others }))}` : ''}</div>
      </div>
      <div className="flex shrink-0 items-center gap-1 sm:gap-2">
        {wa && (
          <a href={waLink(wa.to, reportText(r.figures, { lang, shop, kind: r.kind, mono: true }))} target="_blank" rel="noopener noreferrer" aria-label={t('rep.send_wa')} title={t('rep.send_wa')}
            onClick={() => sent('whatsapp')} className={`${linkButton} ${icon} bg-brand text-white hover:bg-brand-dark`}>
            <MessageCircle className="h-4 w-4" /><span className="max-sm:hidden">{t('rep.send_wa')}</span>
          </a>
        )}
        {mail && (
          <a href={mailLink(mail.to, `${shop} · ${title}`, reportText(r.figures, { lang, shop, kind: r.kind }))} aria-label={t('rep.send_mail')} title={t('rep.send_mail')}
            onClick={() => sent('email')} className={`${linkButton} ${icon} border border-brand text-brand hover:bg-white`}>
            <Mail className="h-4 w-4" /><span className="max-sm:hidden">{t('rep.send_mail')}</span>
          </a>
        )}
        <button type="button" onClick={() => s.go('reports')} aria-label={t('watch.see')} title={t('watch.see')} className={`${linkButton} ${icon} text-ink hover:bg-white`}>
          <Eye className="h-4 w-4 sm:hidden" /><span className="max-sm:hidden">{t('watch.see')}</span>
        </button>
        <button type="button" onClick={snooze} aria-label={t('watch.later')} title={t('watch.later')} className="rounded-btn p-1.5 text-body hover:bg-white">
          <X className="h-4 w-4" />
        </button>
      </div>
    </div>
  )
}
