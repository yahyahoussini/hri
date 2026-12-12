// Keeps the reports that are due (at start, every 5 minutes and when the window comes back) and,
// when one is waiting to be sent, shows a small bar to send it by WhatsApp or e-mail, or to see it.
// Mounted once in the frame; renders nothing when there is nothing to say.
import { useCallback, useEffect, useRef, useState } from 'react'
import { FileBarChart, Mail, MessageCircle, X } from 'lucide-react'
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

export function ReportsWatcher() {
  const { t, lang } = useI18n()
  const s = useSession()
  const on = s.can('reports.view') && s.has('reports')
  const periods = s.can('reports.periods')
  const [waiting, setWaiting] = useState<Pending[]>([])
  const [hidden, setHidden] = useState<string[]>([])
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

  const r = waiting.find((x) => !hidden.includes(x.report_id))
  if (!on || !periods || !r) return null
  const shop = s.m.org_name
  const title = periodTitle(lang, r.kind, r.period_start, r.period_end)
  const wa = r.lines.find((l) => l.channel === 'whatsapp')
  const mail = r.lines.find((l) => l.channel === 'email')
  const others = waiting.filter((x) => x.report_id !== r.report_id && !hidden.includes(x.report_id)).length
  const sent = (channel: 'email' | 'whatsapp') => {
    void markSent(s.org, r.lines, channel).then(() => check()).catch(() => undefined)
  }
  return (
    <div role="status" className="no-print mb-4 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-card border border-brand-lav bg-brand-tint px-4 py-3">
      <FileBarChart className="h-5 w-5 shrink-0 text-brand" />
      <div className="min-w-0 flex-1">
        <div className="text-[14px] font-extrabold text-ink">{t(`watch.ready.${r.kind}`)}</div>
        <div className="text-[12.5px] text-body">{title}{others > 0 ? ` · ${(others === 1 ? t('watch.other_one') : t('watch.others', { n: others }))}` : ''}</div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {wa && (
          <a href={waLink(wa.to, reportText(r.figures, { lang, shop, kind: r.kind, mono: true }))} target="_blank" rel="noopener noreferrer"
            onClick={() => sent('whatsapp')} className={`${linkButton} bg-brand text-white hover:bg-brand-dark`}>
            <MessageCircle className="h-4 w-4" />{t('rep.send_wa')}
          </a>
        )}
        {mail && (
          <a href={mailLink(mail.to, `${shop} · ${title}`, reportText(r.figures, { lang, shop, kind: r.kind }))}
            onClick={() => sent('email')} className={`${linkButton} border border-brand text-brand hover:bg-white`}>
            <Mail className="h-4 w-4" />{t('rep.send_mail')}
          </a>
        )}
        <button type="button" onClick={() => s.go('reports')} className={`${linkButton} text-ink hover:bg-white`}>{t('watch.see')}</button>
        <button type="button" onClick={() => setHidden((h) => [...h, r.report_id])} aria-label={t('watch.later')} className="rounded-btn p-1.5 text-body hover:bg-white">
          <X className="h-4 w-4" />
        </button>
      </div>
    </div>
  )
}
