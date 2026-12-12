// A reminder to a customer who owes: one tap prepares a polite WhatsApp message in the customer's language,
// gentle or firm, with the balance and the day of the oldest unpaid ticket. The program opens WhatsApp;
// the person presses send. The shop keeps who reminded whom and when; a second reminder the same day asks first.
import { useState } from 'react'
import { BellRing, Copy, MessageCircle } from 'lucide-react'
import { rpc } from '../../lib/api'
import { useI18n } from '../../lib/i18n'
import { useSession } from '../../lib/session'
import { Button, Modal, Note, Seg, errorText, useToast } from '../../ui/kit'
import { localToday } from '../charges/shared'
import { linkButton } from '../reports/Send'
import { waLink } from '../reports/text'
import { hasPhone, msgLang, reminderText, type Tone } from './text'

export interface Remindable {
  id: string; name: string; phone: string | null; lang: string | null; balance: number
  /** The day (or moment) of the oldest unpaid debt. */
  oldest: string | null
  last_reminder: { at: string; by_name: string | null; tone: string } | null
}

/** The day of a moment on this computer's calendar. */
const dayOf = (iso: string) => { const d = new Date(iso); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }

/** "Relancé le 12 déc. 2026 par Salma", or nothing. */
export function RemindedLine({ r }: { r: Remindable['last_reminder'] }) {
  const { t, date } = useI18n()
  if (!r) return null
  return <span className="text-[12px] text-mute" data-reminded>{t('acct.reminded_on', { date: date(r.at, true), name: r.by_name ?? '—' })}</span>
}

export default function RemindModal({ c, onClose, onDone }: { c: Remindable; onClose: () => void; onDone: () => void }) {
  const { t, tt, time } = useI18n()
  const s = useSession()
  const toast = useToast()
  const [tone, setTone] = useState<Tone>('gentle')
  const [again, setAgain] = useState(false)
  const lang = msgLang(c.lang, s.m.settings.default_lang)
  const oldest = c.oldest && c.oldest.length > 10 ? dayOf(c.oldest) : c.oldest
  const text = reminderText(lang, tone, s.m.org_name, c, oldest)
  const today = !!c.last_reminder && dayOf(c.last_reminder.at) === localToday()
  const blocked = today && !again
  const phone = hasPhone(c.phone)
  const record = (channel: 'whatsapp' | 'copy') => {
    rpc('record_customer_reminder', { p_org: s.org, p_customer: c.id, p_tone: tone, p_channel: channel, p_confirm: today })
      .then(() => { toast(t('acct.reminded_ok')); onDone() })
      .catch((e) => toast(errorText(e, t, tt), 'bad'))
  }
  const copy = () => {
    void navigator.clipboard?.writeText(text).catch(() => undefined)
    toast(t('acct.copied'))
    record('copy')
  }
  return (
    <Modal title={t('acct.remind_title', { name: c.name })} sub={t('acct.remind_lang', { lang: t(`acct.lang_${lang}`) })} onClose={onClose}
      footer={<>
        <Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
        {blocked
          ? <Button variant="secondary" icon={<BellRing className="h-4 w-4" />} onClick={() => setAgain(true)}>{t('acct.remind_again')}</Button>
          : phone
            ? <a href={waLink(c.phone, text)} target="_blank" rel="noopener noreferrer" onClick={() => record('whatsapp')} className={`${linkButton} bg-brand text-white hover:bg-brand-dark`}>
                <MessageCircle className="h-4 w-4" />{t('acct.open_wa')}
              </a>
            : <Button icon={<Copy className="h-4 w-4" />} onClick={copy}>{t('acct.copy')}</Button>}
      </>}>
      <div className="space-y-3">
        <Seg value={tone} onChange={setTone} options={(['gentle', 'firm'] as Tone[]).map((x) => ({ value: x, label: t(`acct.tone_${x}`) }))} />
        <textarea className="input min-h-[140px] w-full leading-relaxed" readOnly dir={lang === 'ar' ? 'rtl' : 'ltr'} value={text} aria-label={t('acct.remind')} data-reminder-text />
        {today && c.last_reminder && <Note tone="warn">{t('acct.already_today', { time: time(c.last_reminder.at), name: c.last_reminder.by_name ?? '—' })}</Note>}
        <Note tone="brand">{phone ? t('acct.remind_how') : t('acct.remind_copy_how')}</Note>
      </div>
    </Modal>
  )
}
