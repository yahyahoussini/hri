// Print, send by WhatsApp or e-mail, download: the same four ways out for any report.
import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { Download, Mail, MessageCircle, Printer } from 'lucide-react'
import { rpc } from '../../lib/api'
import { useI18n } from '../../lib/i18n'
import { useSession } from '../../lib/session'
import { Button } from '../../ui/kit'
import Sheet from './Sheet'
import { csvName, mailLink, periodTitle, reportCsv, reportText, waLink, type Figures, type Kind } from './text'

export interface OutLine { outbox_id: string; channel: 'email' | 'whatsapp'; status?: string }

/** A link dressed as a button (a link, so the phone opens WhatsApp or the mail program itself). */
export const linkButton = 'inline-flex items-center justify-center gap-2 rounded-btn px-3 py-1.5 text-[13px] font-bold transition active:translate-y-px'

/** Marks the waiting lines of one channel as sent; a line already sent is left alone. */
export async function markSent(org: string, lines: OutLine[] | undefined, channel: 'email' | 'whatsapp'): Promise<boolean> {
  const todo = (lines ?? []).filter((l) => l.channel === channel && l.status !== 'sent')
  for (const l of todo) await rpc('mark_report_sent', { p_org: org, p_outbox: l.outbox_id, p_ok: true })
  return todo.length > 0
}

/** The text and links of a report, ready to send. */
export function useSendable(f: Figures | null, kind: Kind) {
  const { lang } = useI18n()
  const s = useSession()
  if (!f) return null
  const shop = s.m.org_name
  const subject = `${shop} · ${periodTitle(lang, kind, f.from, f.to)}`
  return {
    wa: waLink(s.m.settings.report_whatsapp, reportText(f, { lang, shop, kind, mono: true })),
    mail: mailLink(s.m.settings.report_email, subject, reportText(f, { lang, shop, kind })),
  }
}

export default function SendBar({ f, kind, lines, onSent }: { f: Figures; kind: Kind; lines?: OutLine[]; onSent?: () => void }) {
  const { t, lang } = useI18n()
  const s = useSession()
  const [printing, setPrinting] = useState(false)
  const links = useSendable(f, kind)!
  useEffect(() => {
    if (!printing) return
    window.print()
    setPrinting(false)
  }, [printing])
  const sent = (channel: 'email' | 'whatsapp') => {
    if (!s.can('reports.periods')) return
    void markSent(s.org, lines, channel).then((any) => { if (any) onSent?.() }).catch(() => undefined)
  }
  const download = () => {
    const blob = new Blob([reportCsv(f, { lang, shop: s.m.org_name, kind })], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = csvName(f)
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="secondary" icon={<Printer className="h-4 w-4" />} onClick={() => setPrinting(true)}>{t('common.print')}</Button>
        <a href={links.wa} target="_blank" rel="noopener noreferrer" onClick={() => sent('whatsapp')} className={`${linkButton} bg-brand text-white hover:bg-brand-dark`}>
          <MessageCircle className="h-4 w-4" />{t('rep.send_wa')}
        </a>
        <a href={links.mail} onClick={() => sent('email')} className={`${linkButton} bg-brand-tint text-brand hover:bg-brand-lav/60`}>
          <Mail className="h-4 w-4" />{t('rep.send_mail')}
        </a>
        <Button size="sm" variant="ghost" icon={<Download className="h-4 w-4" />} onClick={download}>{t('rep.download')}</Button>
      </div>
      {printing && createPortal(<Sheet f={f} kind={kind} shop={s.m.org_name} />, document.body)}
    </>
  )
}
