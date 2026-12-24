// A prepared message, ready to go: WhatsApp (opens with the text in it; the seller presses send there),
// e-mail, or copy. And the editor of the message templates, per language, with named blanks and a preview.
import { useEffect, useState, type ReactNode } from 'react'
import { Copy, Mail, MessageCircle } from 'lucide-react'
import { useI18n } from '../../../src/lib/i18n'
import type { Lang } from '../../../src/lib/types'
import { Button, Field, Modal, Note, Seg, useAction, useToast } from '../../../src/ui/kit'
import { fill, fmtDate, fmtMoney, LANGS, TEMPLATE_IDS, TEMPLATES, templateText, type Templates as Own } from '../lib/links'
import type { Ctx } from '../lib/compose'
import { copyText, mailLink, waLink } from '../lib/share'
import { boToday } from '../lib/store'
import { SectionTitle, useBo } from './bits'

export type How = 'whatsapp' | 'email' | 'copy'

/** WhatsApp, e-mail and copy for one prepared text. onSent tells which one was used. */
export function SendButtons({ text, phone, email, subject, onSent, size = 'md' }: {
  text: string; phone?: string | null; email?: string | null; subject: string; onSent?: (how: How) => void; size?: 'sm' | 'md'
}) {
  const { t } = useI18n()
  const toast = useToast()
  const pad = size === 'sm' ? 'px-3 py-1.5 text-[13px]' : 'px-4 py-2.5 text-[14px]'
  return (
    <div className="flex flex-wrap gap-2">
      {phone && (
        <a className={`inline-flex items-center gap-2 rounded-btn bg-ok font-bold text-white ${pad}`} href={waLink(phone, text)} target="_blank" rel="noopener noreferrer"
          onClick={() => onSent?.('whatsapp')}>
          <MessageCircle className="h-4 w-4" />{t('bo.code.whatsapp')}
        </a>
      )}
      <a className={`inline-flex items-center gap-2 rounded-btn border border-line bg-white font-bold text-ink ${pad}`} href={mailLink(email, subject, text)}
        onClick={() => onSent?.('email')}>
        <Mail className="h-4 w-4" />{t('bo.code.email')}
      </a>
      <Button size={size} variant="secondary" icon={<Copy className="h-4 w-4" />} onClick={async () => {
        if (await copyText(text)) toast(t('bo.code.copied')); else toast(t('bo.code.copy_failed'), 'bad')
        onSent?.('copy')
      }}>{t('bo.code.copy')}</Button>
    </div>
  )
}

/** A message shown before it goes: it can be touched up, then sent by WhatsApp, e-mail or copy. */
export function SendSheet({ title, sub, text, phone, email, subject, lang, onSent, onClose, children }: {
  title: string; sub?: string; text: string; phone?: string | null; email?: string | null; subject: string; lang: Lang
  onSent?: (how: How) => void; onClose: () => void; children?: ReactNode
}) {
  const { t } = useI18n()
  const [body, setBody] = useState(text)
  useEffect(() => setBody(text), [text])
  return (
    <Modal wide title={title} sub={sub} onClose={onClose}>
      <div className="space-y-3">
        {children}
        <Field label={t('bo.msg.text', { lang: t(`bo.lang.${lang}`) })}>
          <textarea className="input h-48 text-[13.5px]" dir={lang === 'ar' ? 'rtl' : 'ltr'} name="message" value={body} onChange={(e) => setBody(e.target.value)} />
        </Field>
        <SendButtons text={body} phone={phone} email={email} subject={subject} onSent={onSent} />
        {!phone && <div className="text-[12.5px] text-mute">{t('bo.code.no_phone')}</div>}
        <Note tone="brand">{t('bo.msg.you_send')}</Note>
      </div>
    </Modal>
  )
}

/** Values to show what a template gives, in its language. */
function sample(lang: Lang, seller: string, phone: string): Record<string, string> {
  const in30 = new Date(Date.parse(`${boToday()}T12:00:00Z`) + 30 * 86_400_000).toISOString().slice(0, 10)
  return {
    shop: 'Épicerie Al Amal', owner: 'Hassan', link: 'https://caisse.example.ma/#…', code: 'HRI1.…', terms: '…',
    until: fmtDate(lang, in30), since: fmtDate(lang, boToday()), last: fmtDate(lang, boToday()), amount: fmtMoney(lang, 300),
    offer: `${fmtMoney(lang, 300)}`, seller, seller_phone: phone,
  }
}

/** The settings' editor: each message, in each language, with its blanks and a preview. */
export function Templates() {
  const { t } = useI18n()
  const s = useBo()
  const act = useAction()
  const [own, setOwn] = useState<Own>(s.me.templates ?? {})
  const [id, setId] = useState<string>('invite')
  const [lang, setLang] = useState<Lang>('fr')
  const text = templateText(lang, id, own)
  const custom = !!own[id]?.[lang]?.trim()
  const set = (v: string) => setOwn({ ...own, [id]: { ...(own[id] ?? {}), [lang]: v } })
  const reset = () => { const next = { ...(own[id] ?? {}) }; delete next[lang]; setOwn({ ...own, [id]: next }) }
  const save = () => act.run(async () => {
    await s.api('bo_templates_save', { p_templates: own })
    await s.refresh()
  }, t('bo.common.saved'))
  return (
    <div className="space-y-3">
      <SectionTitle>{t('bo.tplset.title')}</SectionTitle>
      <p className="text-[13px] text-body">{t('bo.tplset.explain')}</p>
      <div className="flex flex-wrap items-end gap-3">
        <Field label={t('bo.tplset.which')}>
          <select className="input w-auto min-w-[220px]" value={id} onChange={(e) => setId(e.target.value)}>
            {TEMPLATE_IDS.map((x) => <option key={x} value={x}>{t(`bo.tplname.${x}`)}</option>)}
          </select>
        </Field>
        <Seg value={lang} onChange={setLang} options={LANGS.map((l) => ({ value: l, label: t(`bo.lang.${l}`) }))} />
      </div>
      <div className="grid gap-3 lg:grid-cols-2">
        <div className="space-y-2">
          <textarea className="input h-48 text-[13.5px]" dir={lang === 'ar' ? 'rtl' : 'ltr'} aria-label={t('bo.tplset.text')} value={text} onChange={(e) => set(e.target.value)} />
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[12px] text-mute">{t('bo.tplset.blanks')}</span>
            {TEMPLATES[id].map((b) => (
              <button key={b} type="button" className="rounded-full bg-brand-tint px-2 py-0.5 font-mono text-[12px] text-brand" dir="ltr"
                onClick={() => set(`${text}${text.endsWith(' ') || text.endsWith('\n') ? '' : ' '}{${b}}`)}>{`{${b}}`}</button>
            ))}
          </div>
          <div className="text-[12px] text-mute">{TEMPLATES[id].map((b) => `{${b}} = ${t(`bo.blank.${b}`)}`).join(' · ')}</div>
        </div>
        <div>
          <div className="mb-1 text-[12.5px] font-bold text-ink">{t('bo.tplset.preview')}</div>
          <p className="whitespace-pre-wrap break-words rounded-btn bg-panel p-3 text-[13.5px] text-ink" dir={lang === 'ar' ? 'rtl' : 'ltr'}>
            {fill(text, sample(lang, s.me.seller.name ?? s.me.name, s.me.seller.phone ?? ''))}
          </p>
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button busy={act.busy} onClick={save}>{t('bo.common.save')}</Button>
        {custom && <Button variant="ghost" onClick={reset}>{t('bo.tplset.reset')}</Button>}
      </div>
    </div>
  )
}

/** What every prepared message needs from the settings. */
export function useCompose(): Ctx {
  const s = useBo()
  return { shopUrl: s.me.shop_url, seller: s.me.seller, sellerName: s.me.seller.name ?? s.me.name, templates: s.me.templates ?? {} }
}

/** Notes that a message went (the program cannot know whether it was really sent; it keeps the trace). */
export function useSentMark() {
  const s = useBo()
  return (client: string, kind: string, how: How) => { void s.api('bo_message_sent', { p_client: client, p_kind: kind, p_how: how }).catch(() => undefined) }
}
