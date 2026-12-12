// Settings › Reports: when the day ends, where the reports go, which reports are kept and sent.
import { useEffect, useState } from 'react'
import { Mail, MessageCircle } from 'lucide-react'
import { rpc } from '../../lib/api'
import { useI18n } from '../../lib/i18n'
import { useSession } from '../../lib/session'
import { Button, Card, Field, Note, Refused, Spinner, Toggle, useAction, useLoad } from '../../ui/kit'
import { linkButton } from '../reports/Send'
import { mailLink, waDigits, waLink } from '../reports/text'

type KindRow = { kind: 'day' | 'week' | 'month' | 'year'; keep: boolean; send: boolean }
interface State { kinds: KindRow[]; kept: number; waiting: number; last_sent_at: string | null }

const input = 'w-full rounded-btn border border-line bg-white px-3 py-2.5 text-[14px] text-ink outline-none focus:border-brand'
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/

export default function ReportsSettings() {
  const { t, date } = useI18n()
  const s = useSession()
  const { busy, run } = useAction()
  const st = useLoad(() => rpc<State>('report_settings', { p_org: s.org }), [s.org])
  const [kinds, setKinds] = useState<KindRow[] | null>(null)
  useEffect(() => { if (st.data) setKinds(st.data.kinds) }, [st.data])

  const set = s.m.settings
  const [closing, setClosing] = useState(set.closing_time ?? '21:00')
  const [email, setEmail] = useState(set.report_email ?? '')
  const [phone, setPhone] = useState(set.report_whatsapp ?? '')
  const [problem, setProblem] = useState<string | null>(null)
  const changed = closing !== (set.closing_time ?? '21:00') || email !== (set.report_email ?? '') || phone !== (set.report_whatsapp ?? '')

  const save = async () => {
    setProblem(null)
    if (!/^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(closing)) return setProblem(t('rset.bad_time'))
    if (email.trim() && !EMAIL.test(email.trim())) return setProblem(t('rset.bad_email'))
    if (phone.trim() && waDigits(phone).length < 9) return setProblem(t('rset.bad_phone'))
    const ok = await run(() => rpc('update_org_settings', { p_org: s.org, p_settings: { closing_time: closing, report_email: email.trim(), report_whatsapp: phone.trim() } }), t('common.saved'))
    if (ok) { await s.reload(); st.reload() }
  }
  const toggle = async (kind: KindRow['kind'], field: 'keep' | 'send', value: boolean) => {
    if (!kinds) return
    const next = kinds.map((k) => (k.kind === kind ? { ...k, [field]: value } : k))
    setKinds(next)
    const ok = await run(() => rpc('set_report_settings', { p_org: s.org, p_kinds: next.filter((k) => k.kind === kind) }))
    if (!ok) setKinds(kinds)
  }
  const testText = t('rset.test_text', { shop: s.m.org_name })

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card className="p-5">
        <h2 className="text-[16px] font-extrabold text-ink">{t('rset.where_title')}</h2>
        <p className="mb-4 mt-1 text-[13.5px] text-body">{t('rset.where_sub')}</p>
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void save() }}>
          <Field label={t('rset.closing')} hint={t('rset.closing_hint')}>
            <input type="time" value={closing} onChange={(e) => setClosing(e.target.value)} className={input} />
          </Field>
          <Field label={t('rset.email')} hint={t('rset.email_hint')}>
            <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder={t('rset.email_ph')} className={input} autoComplete="email" />
          </Field>
          <Field label={t('rset.whatsapp')} hint={t('rset.whatsapp_hint')}>
            <input type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="06 00 00 00 00" className={input} dir="ltr" />
          </Field>
          {problem && <Note tone="warn">{problem}</Note>}
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <Button type="submit" busy={busy} disabled={!changed}>{t('common.save')}</Button>
          </div>
        </form>

        <div className="mt-5 border-t border-line pt-4">
          <div className="text-[13px] font-bold text-ink">{t('rset.test')}</div>
          <p className="mb-2 text-[12.5px] text-body">{t('rset.test_sub')}</p>
          <div className="flex flex-wrap gap-2">
            {set.report_whatsapp
              ? <a href={waLink(set.report_whatsapp, testText)} target="_blank" rel="noopener noreferrer" className={`${linkButton} bg-brand-tint text-brand`}><MessageCircle className="h-4 w-4" />{t('rset.test_wa')}</a>
              : null}
            {set.report_email
              ? <a href={mailLink(set.report_email, testText, testText)} className={`${linkButton} bg-brand-tint text-brand`}><Mail className="h-4 w-4" />{t('rset.test_mail')}</a>
              : null}
            {!set.report_whatsapp && !set.report_email && <span className="text-[12.5px] text-mute">{t('rset.test_none')}</span>}
          </div>
        </div>
      </Card>

      <Card className="overflow-hidden">
        <div className="border-b border-line px-5 py-4">
          <h2 className="text-[16px] font-extrabold text-ink">{t('rset.which_title')}</h2>
          <p className="mt-1 text-[13.5px] text-body">{t('rset.which_sub')}</p>
        </div>
        {st.error ? <Refused error={st.error} /> : !st.data || !kinds ? <Spinner /> : (
          <>
            <table className="w-full text-[14px]">
              <thead><tr className="text-[11.5px] uppercase tracking-wider text-mute">
                <th className="px-5 py-2 text-start font-bold">{t('rep.col.kind')}</th>
                <th className="px-5 py-2 text-center font-bold">{t('rset.keep')}</th>
                <th className="px-5 py-2 text-center font-bold">{t('rset.send')}</th>
              </tr></thead>
              <tbody className="divide-y divide-line">
                {kinds.map((k) => (
                  <tr key={k.kind}>
                    <td className="px-5 py-3 font-bold text-ink">{t(`rep.kind.${k.kind}`)}</td>
                    <td className="px-5 py-3 text-center"><Toggle on={k.keep} label={`${t('rset.keep')} · ${t(`rep.kind.${k.kind}`)}`} onChange={(v) => void toggle(k.kind, 'keep', v)} /></td>
                    <td className="px-5 py-3 text-center"><Toggle on={k.send} label={`${t('rset.send')} · ${t(`rep.kind.${k.kind}`)}`} onChange={(v) => void toggle(k.kind, 'send', v)} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="border-t border-line px-5 py-3 text-[12.5px] text-body">
              {t('rset.counts', { kept: st.data.kept, waiting: st.data.waiting })}
              {st.data.last_sent_at && <> · {t('rset.last_sent', { date: date(st.data.last_sent_at, true) })}</>}
            </div>
          </>
        )}
      </Card>
    </div>
  )
}
