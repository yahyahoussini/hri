// A new client in a few clicks: who (the shop), what (one of the seller's offers, adjusted), the devices of
// the shop. Finishing makes the client's file, his contract and his reference, and shows the invitation
// ready to go in his language: WhatsApp, e-mail or copy.
import { useEffect, useState } from 'react'
import { Check } from 'lucide-react'
import { newId } from '../../../src/lib/api'
import { useI18n } from '../../../src/lib/i18n'
import type { Lang } from '../../../src/lib/types'
import { Button, cx, Field, Modal, Note, Refused, Seg, Spinner, Toggle, useAction, useLoad } from '../../../src/ui/kit'
import { invitation } from '../lib/compose'
import { LANGS } from '../lib/links'
import { boToday } from '../lib/store'
import { SectionTitle, useBo, type Row } from '../ui/bits'
import { SendButtons, useCompose, useSentMark } from '../ui/Messages'
import { OfferFields, offerOf, ShopUrlForm, useOfferWords, type OfferForm } from './Setup'

type Step = 'who' | 'what' | 'devices' | 'done'
interface Who { shop_name: string; owner_name: string; phone: string; city: string; ice: string; email: string; lang: Lang }
interface Devices { printer: '' | '58' | '80'; link: 'usb' | 'serial' | 'browser'; drawer: boolean; scanner: boolean; card: boolean }

const TRIAL: Row = { id: '', name: '', kind: 'trial', price: 0, tills: 1, grace_days: 7 }

export function NewClient({ onClose, onOpen }: { onClose: () => void; onOpen: (id: string) => void }) {
  const { t, lang: screenLang } = useI18n()
  const s = useBo()
  const act = useAction()
  const ctx = useCompose()
  const mark = useSentMark()
  const words = useOfferWords()
  const contract = s.can('contract')
  const offers = useLoad(() => (contract ? s.api<Row>('bo_offers') : Promise.resolve({ offers: [] })), [])
  const active: Row[] = (offers.data?.offers ?? []).filter((o: Row) => o.is_active)
  const [step, setStep] = useState<Step>('who')
  const [id] = useState(newId)
  const [who, setWho] = useState<Who>({ shop_name: '', owner_name: '', phone: '', city: '', ice: '', email: '', lang: screenLang })
  const [offer, setOffer] = useState<string | null>(null)       // the chosen offer's id, '' for "made to measure"
  const [f, setF] = useState<OfferForm>(offerOf(TRIAL))
  const [dev, setDev] = useState<Devices>({ printer: '80', link: 'usb', drawer: true, scanner: true, card: false })
  const [made, setMade] = useState<Row | null>(null)
  const [url, setUrl] = useState(s.me.shop_url)

  const pick = (o: Row | null) => { setOffer(o?.id ?? ''); setF(offerOf(o ?? { ...TRIAL, kind: 'monthly', price: '' })) }
  const chosen = offer ?? (active[0]?.id ?? null)
  const first = active[0]
  useEffect(() => { if (first) { setOffer((o) => o ?? first.id); setF((x) => (x.name ? x : offerOf(first))) } }, [first])

  const upWho = (k: keyof Who, v: string) => setWho({ ...who, [k]: v })
  const steps: Step[] = contract ? ['who', 'what', 'devices'] : ['who', 'devices']
  const at = steps.indexOf(step)
  const next = () => setStep(steps[at + 1] ?? 'devices')
  const back = () => setStep(steps[Math.max(0, at - 1)])

  const finish = () => act.run(async () => {
    const equipment = { ...(dev.printer ? { printer: { width: Number(dev.printer), link: dev.link } } : {}), drawer: dev.drawer, scanner: dev.scanner, card: dev.card }
    const r = await s.api<Row>('bo_client_save', {
      p_client: { id, shop_name: who.shop_name, owner_name: who.owner_name, phone: who.phone, whatsapp: who.phone, city: who.city, ice: who.ice,
        email: who.email, lang: who.lang, equipment, offer_id: chosen || null },
      p_contract: contract ? { kind: f.kind, price: f.kind === 'trial' ? 0 : Number(f.price || 0), started_on: boToday(), grace_days: Number(f.grace_days || 0),
        tills: Number(f.tills || 1), modules: f.modules } : null,
    })
    setMade({ id: r.id, ref: r.ref, shop_name: who.shop_name.trim(), owner_name: who.owner_name.trim(), city: who.city.trim(), ice: who.ice.trim(),
      whatsapp: who.phone.trim(), email: who.email.trim(), lang: who.lang, equipment })
    setStep('done')
  })

  const okWho = who.shop_name.trim().length >= 2
  const okWhat = !contract || f.kind === 'trial' || f.price !== ''
  const title = step === 'done' && made ? t('bo.new.done_title', { ref: made.ref }) : t('bo.clients.new')
  const prepared = made ? invitation({ ...ctx, shopUrl: url }, made) : null

  return (
    <Modal wide title={title} sub={step === 'done' ? made?.shop_name : t('bo.new.step_of', { n: at + 1, total: steps.length })} onClose={onClose} footer={step === 'done' ? (
      <>
        <Button variant="ghost" onClick={onClose}>{t('bo.common.close')}</Button>
        <Button onClick={() => made && onOpen(made.id)}>{t('bo.new.open_file')}</Button>
      </>
    ) : (
      <>
        {at > 0 ? <Button variant="ghost" onClick={back}>{t('bo.new.back')}</Button> : <Button variant="ghost" onClick={onClose}>{t('bo.common.cancel')}</Button>}
        {step === 'devices'
          ? <Button busy={act.busy} disabled={!okWho || !okWhat} icon={<Check className="h-4 w-4" />} onClick={finish}>{t('bo.new.finish')}</Button>
          : <Button arrow disabled={step === 'who' ? !okWho : !okWhat} onClick={next}>{t('bo.new.next')}</Button>}
      </>
    )}>
      {step !== 'done' && (
        <ol className="mb-4 flex flex-wrap gap-3 text-[12.5px] font-bold">
          {steps.map((x, i) => <li key={x} className={x === step ? 'text-brand' : 'text-mute'}>{i + 1}. {t(`bo.new.step_${x}`)}</li>)}
        </ol>
      )}

      {step === 'who' && (
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (okWho) next() }}>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t('bo.client.shop_name')}><input className="input" name="shop_name" value={who.shop_name} onChange={(e) => upWho('shop_name', e.target.value)} autoFocus /></Field>
            <Field label={t('bo.client.owner_name')}><input className="input" name="owner_name" value={who.owner_name} onChange={(e) => upWho('owner_name', e.target.value)} /></Field>
            <Field label={t('bo.new.phone')} hint={t('bo.new.phone_hint')}><input className="input" name="phone" type="tel" dir="ltr" value={who.phone} onChange={(e) => upWho('phone', e.target.value)} /></Field>
            <Field label={t('bo.client.city')}><input className="input" name="city" value={who.city} onChange={(e) => upWho('city', e.target.value)} /></Field>
            <Field label={t('bo.new.ice')}><input className="input" name="ice" inputMode="numeric" dir="ltr" value={who.ice} onChange={(e) => upWho('ice', e.target.value)} /></Field>
            <Field label={t('bo.new.email')}><input className="input" name="email" type="email" dir="ltr" value={who.email} onChange={(e) => upWho('email', e.target.value)} /></Field>
          </div>
          <div>
            <div className="mb-1 text-[12.5px] font-bold text-ink">{t('bo.new.lang')}</div>
            <Seg value={who.lang} onChange={(l) => upWho('lang', l)} options={LANGS.map((l) => ({ value: l, label: t(`bo.lang.${l}`) }))} />
          </div>
          <button type="submit" hidden />
        </form>
      )}

      {step === 'what' && (offers.error ? <Refused error={offers.error} /> : !offers.data ? <Spinner /> : (
        <div className="space-y-4">
          {active.length === 0
            ? <Note tone="brand">{t('bo.new.no_offers')}</Note>
            : (
              <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label={t('bo.offer.title')}>
                {[...active, null].map((o) => {
                  const on = o ? chosen === o.id : chosen === ''
                  return (
                    <button key={o?.id ?? 'custom'} type="button" role="radio" aria-checked={on} onClick={() => pick(o)}
                      className={cx('rounded-card border-2 p-3 text-start transition', on ? 'border-brand bg-brand-tint' : 'border-line bg-white hover:border-brand-lav')}>
                      <div className="font-bold text-ink">{o ? o.name : t('bo.new.custom')}</div>
                      <div className="text-[12.5px] text-body">{o ? words(o) : t('bo.new.custom_sub')}</div>
                    </button>
                  )
                })}
              </div>
            )}
          <div>
            <SectionTitle>{t('bo.new.adjust')}</SectionTitle>
            <OfferFields f={f} set={setF} />
          </div>
        </div>
      ))}

      {step === 'devices' && (
        <div className="space-y-4">
          <p className="text-[13.5px] text-body">{t('bo.new.devices_explain')}</p>
          <div>
            <div className="mb-1 text-[12.5px] font-bold text-ink">{t('bo.new.printer')}</div>
            <Seg value={dev.printer} onChange={(v) => setDev({ ...dev, printer: v })}
              options={[{ value: '' as const, label: t('bo.new.printer_none') }, { value: '58' as const, label: '58 mm' }, { value: '80' as const, label: '80 mm' }]} />
          </div>
          {dev.printer && (
            <div>
              <div className="mb-1 text-[12.5px] font-bold text-ink">{t('bo.new.printer_link')}</div>
              <Seg value={dev.link} onChange={(v) => setDev({ ...dev, link: v })}
                options={(['usb', 'serial', 'browser'] as const).map((l) => ({ value: l, label: t(`bo.new.link_${l}`) }))} />
            </div>
          )}
          <div className="grid gap-1.5 sm:grid-cols-3">
            {(['drawer', 'scanner', 'card'] as const).map((k) => (
              <div key={k} className="flex items-center justify-between gap-2 rounded-btn border border-line px-3 py-2">
                <span className="text-[13.5px] font-semibold text-ink">{t(`bo.new.${k}`)}</span>
                <Toggle label={t(`bo.new.${k}`)} on={dev[k]} onChange={(on) => setDev({ ...dev, [k]: on })} />
              </div>
            ))}
          </div>
        </div>
      )}

      {step === 'done' && made && prepared && (
        <div className="space-y-3">
          <Note tone="ok">{t('bo.new.done_sub', { ref: made.ref })}</Note>
          {!url && (s.can('settings')
            ? <div className="rounded-btn border border-line p-3"><Note tone="warn">{t('bo.setup.shop_url_missing')}</Note><div className="mt-2"><ShopUrlForm api={s.api} value={null} compact onSaved={(u) => { setUrl(u); void s.refresh() }} /></div></div>
            : <Note tone="warn">{t('bo.setup.shop_url_missing')}</Note>)}
          <SectionTitle>{t('bo.new.invite_title')}</SectionTitle>
          <p className="whitespace-pre-wrap rounded-btn bg-panel p-3 text-[13.5px] text-ink" dir={prepared.lang === 'ar' ? 'rtl' : 'ltr'} data-testid="invite-text">{prepared.text}</p>
          <SendButtons text={prepared.text} phone={prepared.phone} email={prepared.email} subject={prepared.subject} onSent={(how) => mark(made.id, 'invite', how)} />
        </div>
      )}
    </Modal>
  )
}
