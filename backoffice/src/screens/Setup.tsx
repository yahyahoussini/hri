// Réglages: the shop program's address (for the links sent to the shops), the seller's business identity
// (printed on receipts), his own offers, how long the opened signing key stays open, the windows of
// "due soon", and the message templates. Defined once, used by every new client and every message.
import { useState } from 'react'
import { Pencil, Plus } from 'lucide-react'
import { newId } from '../../../src/lib/api'
import { useI18n } from '../../../src/lib/i18n'
import { Badge, Button, Card, Empty, Field, Modal, Note, PageHead, Refused, Spinner, Toggle, useAction, useLoad } from '../../../src/ui/kit'
import { ConfirmBox, KINDS, PARTS, SectionTitle, useBo, type Row } from '../ui/bits'
import { Templates } from '../ui/Messages'

type Api = <T = any>(fn: string, args?: Record<string, unknown>) => Promise<T>

/** The address of the shop program, asked at first start and kept in the settings. */
export function ShopUrlForm({ api, value, onSaved, compact }: { api: Api; value: string | null; onSaved: (url: string | null) => void; compact?: boolean }) {
  const { t } = useI18n()
  const act = useAction()
  const [url, setUrl] = useState(value ?? '')
  const save = () => act.run(async () => {
    const r = await api<Row>('bo_setup_save', { p_setup: { shop_url: url } })
    setUrl(r.shop_url ?? '')
    onSaved(r.shop_url)
  }, t('bo.common.saved'))
  return (
    <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); void save() }}>
      <Field label={t('bo.setup.shop_url')} hint={t('bo.setup.shop_url_hint')}>
        <input className="input font-mono text-[13px]" dir="ltr" name="shop-url" type="url" inputMode="url" placeholder="https://caisse.example.ma"
          value={url} onChange={(e) => setUrl(e.target.value)} />
      </Field>
      {!compact && <p className="text-[12.5px] text-mute">{t('bo.setup.shop_url_why')}</p>}
      <Button type="submit" size={compact ? 'sm' : 'md'} variant={compact ? 'secondary' : 'primary'} busy={act.busy}>{t('bo.common.save')}</Button>
    </form>
  )
}

function BizForm({ data, onSaved }: { data: Row; onSaved: () => void }) {
  const { t } = useI18n()
  const s = useBo()
  const act = useAction()
  const [f, setF] = useState<Record<string, string>>({
    biz_name: data.biz_own.name ?? '', biz_ice: data.biz_own.ice ?? '', biz_address: data.biz_own.address ?? '', biz_phone: data.biz_own.phone ?? '',
  })
  const save = () => act.run(async () => {
    await s.api('bo_setup_save', { p_setup: f })
    await s.refresh()
    onSaved()
  }, t('bo.common.saved'))
  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        {(['biz_name', 'biz_ice', 'biz_address', 'biz_phone'] as const).map((k) => (
          <Field key={k} label={t(`bo.setup.${k}`)}>
            <input className="input" name={k} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })}
              placeholder={k === 'biz_name' ? data.biz.name ?? '' : k === 'biz_phone' ? data.biz.phone ?? '' : ''} inputMode={k === 'biz_ice' ? 'numeric' : undefined} />
          </Field>
        ))}
      </div>
      <p className="text-[12.5px] text-mute">{t('bo.setup.biz_hint')}</p>
      <Button busy={act.busy} onClick={save}>{t('bo.common.save')}</Button>
    </div>
  )
}

function NumbersForm({ data, onSaved }: { data: Row; onSaved: () => void }) {
  const { t } = useI18n()
  const s = useBo()
  const act = useAction()
  const keys = ['sign_idle_minutes', 'due_days', 'trial_warn_days', 'backup_days'] as const
  const [f, setF] = useState<Record<string, string>>(Object.fromEntries(keys.map((k) => [k, String(data[k])])))
  const save = () => act.run(async () => {
    await s.api('bo_setup_save', { p_setup: Object.fromEntries(keys.map((k) => [k, Number(f[k])])) })
    await s.refresh()
    onSaved()
  }, t('bo.common.saved'))
  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        {keys.map((k) => (
          <Field key={k} label={t(`bo.setup.${k}`)}>
            <input className="input" name={k} type="number" min={k === 'trial_warn_days' ? 0 : 1} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} />
          </Field>
        ))}
      </div>
      <Button busy={act.busy} onClick={save}>{t('bo.common.save')}</Button>
    </div>
  )
}

/** One offer as the form edits it. */
export interface OfferForm { id: string; name: string; kind: string; price: string; tills: string; grace_days: string; modules: string[] }
export const offerOf = (o?: Row): OfferForm => ({
  id: o?.id ?? newId(), name: o?.name ?? '', kind: o?.kind ?? 'monthly', price: o ? String(o.price) : '', tills: String(o?.tills ?? 1),
  grace_days: String(o?.grace_days ?? 7), modules: [...(o?.modules ?? PARTS)],
})

/** Kind, price, tills, days of grace and parts: the fields an offer and a new client's contract share. */
export function OfferFields({ f, set, withName }: { f: OfferForm; set: (f: OfferForm) => void; withName?: boolean }) {
  const { t } = useI18n()
  const up = (k: keyof OfferForm, v: any) => set({ ...f, [k]: v })
  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        {withName && <Field label={t('bo.offer.name')} className="sm:col-span-2"><input className="input" name="offer-name" value={f.name} onChange={(e) => up('name', e.target.value)} autoFocus /></Field>}
        <Field label={t('bo.contract.kind')}>
          <select className="input" value={f.kind} onChange={(e) => up('kind', e.target.value)}>
            {KINDS.map((k) => <option key={k} value={k}>{t(`bo.kind.${k}`)}</option>)}
          </select>
        </Field>
        {f.kind !== 'trial' && (
          <Field label={t(`bo.contract.price_${f.kind}`)} hint={t('bo.contract.price_hint')}>
            <input className="input" name="price" type="number" min={0} step="0.01" inputMode="decimal" value={f.price} onChange={(e) => up('price', e.target.value)} />
          </Field>
        )}
        <Field label={t('bo.contract.tills')}><input className="input" name="tills" type="number" min={1} max={50} value={f.tills} onChange={(e) => up('tills', e.target.value)} /></Field>
        {f.kind !== 'lifetime' && (
          <Field label={t('bo.contract.grace_days')}><input className="input" name="grace" type="number" min={0} max={60} value={f.grace_days} onChange={(e) => up('grace_days', e.target.value)} /></Field>
        )}
      </div>
      <div>
        <div className="mb-1.5 text-[12.5px] font-bold text-ink">{t('bo.contract.parts')}</div>
        <div className="grid gap-1.5 sm:grid-cols-2">
          {PARTS.map((p) => (
            <div key={p} className="flex items-center justify-between gap-2 rounded-btn border border-line px-3 py-2">
              <span className="text-[13.5px] font-semibold text-ink">{t(`bo.part.${p}`)}</span>
              <Toggle label={t(`bo.part.${p}`)} on={f.modules.includes(p)} onChange={(on) => up('modules', on ? [...f.modules, p] : f.modules.filter((m) => m !== p))} />
            </div>
          ))}
        </div>
        <div className="mt-1.5 text-[12px] text-mute">{t('bo.contract.till_always')}</div>
      </div>
    </div>
  )
}

function OfferBox({ offer, onClose, onSaved }: { offer?: Row; onClose: () => void; onSaved: () => void }) {
  const { t } = useI18n()
  const s = useBo()
  const act = useAction()
  const [f, setF] = useState<OfferForm>(offerOf(offer))
  const save = () => act.run(async () => {
    await s.api('bo_offer_save', { p_offer: { ...f, price: f.kind === 'trial' ? 0 : Number(f.price || 0), tills: Number(f.tills || 1), grace_days: Number(f.grace_days || 0) } })
    onSaved()
  }, t('bo.common.saved'))
  return (
    <Modal wide title={offer ? t('bo.offer.edit') : t('bo.offer.add')} onClose={onClose} footer={
      <>
        <Button variant="ghost" onClick={onClose}>{t('bo.common.cancel')}</Button>
        <Button busy={act.busy} disabled={f.name.trim().length < 2 || (f.kind !== 'trial' && f.price === '')} onClick={save}>{t('bo.common.save')}</Button>
      </>
    }>
      <OfferFields f={f} set={setF} withName />
    </Modal>
  )
}

/** "Mensuel · 300,00 DH · 1 caisse · 7 jours de grâce" */
export function useOfferWords() {
  const { t, money } = useI18n()
  return (o: Row) => [
    t(`bo.kind.${o.kind}`),
    o.kind === 'trial' ? null : money(o.price),
    t('bo.words.tills', { n: o.tills }),
    o.kind === 'lifetime' ? null : t('bo.words.grace', { n: o.grace_days }),
  ].filter(Boolean).join(' · ')
}

function Offers() {
  const { t } = useI18n()
  const s = useBo()
  const q = useLoad(() => s.api<Row>('bo_offers'), [])
  const words = useOfferWords()
  const [box, setBox] = useState<Row | 'new' | null>(null)
  const [removing, setRemoving] = useState<Row | null>(null)
  const list: Row[] = (q.data?.offers ?? []).filter((o: Row) => o.is_active)
  return (
    <>
      <SectionTitle right={<Button size="sm" icon={<Plus className="h-4 w-4" />} onClick={() => setBox('new')}>{t('bo.offer.add')}</Button>}>{t('bo.offer.title')}</SectionTitle>
      <p className="mb-2 text-[13px] text-body">{t('bo.offer.explain')}</p>
      {q.error ? <Refused error={q.error} /> : !q.data ? <Spinner /> : list.length === 0 ? <Empty title={t('bo.offer.none')} /> : (
        <ul className="divide-y divide-line">
          {list.map((o) => (
            <li key={o.id} className="flex flex-wrap items-center gap-3 py-2">
              <div className="min-w-0 flex-1">
                <div className="font-bold text-ink">{o.name}</div>
                <div className="text-[12.5px] text-body">{words(o)}</div>
              </div>
              <Badge tone="brand">{t('bo.offer.parts_n', { n: o.modules.length })}</Badge>
              <Button size="sm" variant="soft" icon={<Pencil className="h-3.5 w-3.5" />} onClick={() => setBox(o)}>{t('bo.common.edit')}</Button>
              <Button size="sm" variant="ghost" onClick={() => setRemoving(o)}>{t('bo.common.remove')}</Button>
            </li>
          ))}
        </ul>
      )}
      {box && <OfferBox offer={box === 'new' ? undefined : box} onClose={() => setBox(null)} onSaved={() => { setBox(null); q.reload() }} />}
      {removing && <ConfirmBox title={t('bo.offer.remove', { name: removing.name })} text={t('bo.offer.remove_text')} okLabel={t('bo.common.remove')} danger
        onClose={() => setRemoving(null)} onOk={async () => { await s.api('bo_offer_remove', { p_id: removing.id }); q.reload() }} />}
    </>
  )
}

export function Setup() {
  const { t } = useI18n()
  const s = useBo()
  const me = s.me
  return (
    <div>
      <PageHead kicker={t('bo.nav.setup')} title={t('bo.setup.title')} sub={t('bo.setup.sub')} />
      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="p-4">
          <SectionTitle>{t('bo.setup.shop_title')}</SectionTitle>
          {!me.shop_url && <div className="mb-3"><Note tone="warn">{t('bo.setup.shop_url_missing')}</Note></div>}
          <ShopUrlForm api={s.api} value={me.shop_url} onSaved={() => void s.refresh()} />
        </Card>
        <Card className="p-4">
          <SectionTitle>{t('bo.setup.biz_title')}</SectionTitle>
          <BizForm data={me} onSaved={() => undefined} />
        </Card>
        <Card className="p-4 lg:col-span-2"><Offers /></Card>
        <Card className="p-4 lg:col-span-2"><Templates /></Card>
        <Card className="p-4 lg:col-span-2">
          <SectionTitle>{t('bo.setup.numbers_title')}</SectionTitle>
          <NumbersForm data={me} onSaved={() => undefined} />
        </Card>
      </div>
    </div>
  )
}
