// Stock › Promotions: a lower price for some days (and hours, and days of the week), on some products, a family or the
// whole shop. The back end applies them at the sale with one rule (hri.line_offer): the cheapest legal price wins and
// nothing stacks. Under the cost: said before saving, and only the owner may save it.
import { useEffect, useMemo, useState } from 'react'
import { Plus, Search, Tag, X } from 'lucide-react'
import { rpc } from '../../lib/api'
import { useI18n } from '../../lib/i18n'
import { today } from '../../lib/licence'
import { promoShort, type PromoKind } from '../../lib/promo'
import { useSession } from '../../lib/session'
import type { Level } from '../../lib/types'
import { Badge, Button, Card, Empty, Field, Modal, Note, Refused, Seg, Spinner, cx, errorText, useAction, useLoad } from '../../ui/kit'

const STATE_TONE = { on: 'ok', planned: 'brand', ended: 'neutral', stopped: 'neutral' } as const
const LEVELS: Level[] = ['detail', 'demi_gros', 'gros']
const DAYS = [1, 2, 3, 4, 5, 6, 7]
type Scope = 'products' | 'family' | 'all'

export function PromosTab() {
  const { t, money, date, nm } = useI18n()
  const s = useSession()
  const { busy, run } = useAction()
  const list = useLoad(() => rpc<any[]>('list_promotions', { p_org: s.org }), [s.org])
  const [form, setForm] = useState<any | null>(null)
  const [sure, setSure] = useState<string | null>(null)

  const stop = (p: any) => void run(async () => { await rpc('stop_promotion', { p_org: s.org, p_id: p.id }); list.reload() }, t('promo.stopped_done'))
  const drop = (p: any) => {
    if (sure !== p.id) { setSure(p.id); return }
    void run(async () => { await rpc('delete_promotion', { p_org: s.org, p_id: p.id }); setSure(null); list.reload() }, t('promo.deleted_done'))
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-2xl text-[13.5px] text-body" data-testid="promo-help">
          <p className="font-bold text-ink">{t('promo.help_title')}</p>
          <p className="mt-1">{t('promo.help_rule')}</p>
        </div>
        <Button icon={<Plus className="h-4 w-4" />} onClick={() => setForm({})}>{t('promo.new')}</Button>
      </div>
      {list.error ? <Refused error={list.error} /> : !list.data ? <Spinner /> : list.data.length === 0 ? (
        <Card><Empty icon={<Tag className="h-5 w-5" />} title={t('promo.none')} sub={t('promo.none_sub')} /></Card>
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {list.data.map((p) => (
            <Card key={p.id} className="p-4">
              <div data-promo-row={p.name} className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="truncate text-[15px] font-extrabold text-ink">{p.name}</div>
                  <div className="mt-0.5 text-[13px] text-body">
                    <span className="num font-bold text-brand" dir="ltr">{promoShort(p, money)}</span>
                    {' · '}{p.scope === 'all' ? t('promo.scope_all') : p.scope === 'family' ? (p.family ? nm(p.family) : '—') : p.products.map((x: any) => nm(x)).join(', ')}
                  </div>
                </div>
                <div className="flex flex-wrap gap-1">
                  <Badge tone={STATE_TONE[p.state as keyof typeof STATE_TONE]}>{t(`promo.state_${p.state}`)}</Badge>
                  {p.below_cost && <Badge tone="bad">{t('promo.below_cost_badge')}</Badge>}
                </div>
              </div>
              <div className="mt-2 text-[12.5px] text-body">
                {t('promo.period', { from: date(p.starts_on), to: date(p.ends_on) })}
                {p.from_time && ` · ${p.from_time}–${p.to_time}`}
                {p.days && ` · ${p.days.map((d: number) => t(`promo.day_${d}`)).join(' ')}`}
                {' · '}{p.levels.map((l: Level) => t(`level.${l}`)).join(', ')}
              </div>
              <div className="mt-1 text-[12.5px] text-body">{t('promo.used', { n: p.used.tickets, amount: money(p.used.saving) })}</div>
              <div className="mt-3 flex flex-wrap justify-end gap-2">
                {p.used.lines === 0 && <Button size="sm" variant="ghost" busy={busy} onClick={() => drop(p)}>{sure === p.id ? t('promo.delete_sure') : t('promo.delete')}</Button>}
                {(p.state === 'on' || p.state === 'planned') && <Button size="sm" variant="ghost" busy={busy} onClick={() => stop(p)}>{t('promo.stop')}</Button>}
                {p.state !== 'stopped' && <Button size="sm" variant="soft" onClick={() => setForm(p)}>{t('common.edit')}</Button>}
              </div>
            </Card>
          ))}
        </div>
      )}
      {form && <PromoForm promo={form} onClose={() => setForm(null)} onSaved={() => { setForm(null); list.reload() }} />}
    </div>
  )
}

function addDays(day: string, n: number) {
  const d = new Date(`${day}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

export function PromoForm({ promo, onClose, onSaved }: { promo: any; onClose: () => void; onSaved: () => void }) {
  const { t, tt, money, nm } = useI18n()
  const s = useSession()
  const { busy, run } = useAction()
  const owner = s.m.role === 'owner'
  const [name, setName] = useState<string>(promo.name ?? '')
  const [from, setFrom] = useState<string>(promo.starts_on ?? today())
  const [to, setTo] = useState<string>(promo.ends_on ?? addDays(today(), 6))
  const [hours, setHours] = useState<boolean>(!!promo.from_time)
  const [fromTime, setFromTime] = useState<string>(promo.from_time ?? '18:00')
  const [toTime, setToTime] = useState<string>(promo.to_time ?? '21:00')
  const [days, setDays] = useState<number[]>(promo.days ?? [])
  const [scope, setScope] = useState<Scope>(promo.scope ?? 'products')
  const [products, setProducts] = useState<any[]>(promo.products ?? [])
  const [familyId, setFamilyId] = useState<string>(promo.family_id ?? '')
  const [levels, setLevels] = useState<Level[]>(promo.levels ?? ['detail'])
  const [kind, setKind] = useState<PromoKind>(promo.kind ?? 'percent')
  const [value, setValue] = useState<string>(promo.value != null ? String(promo.value) : '10')
  const [buy, setBuy] = useState<string>(String(promo.buy_qty ?? 3))
  const [pay, setPay] = useState<string>(String(promo.pay_qty ?? 2))
  const [q, setQ] = useState('')
  const [confirm, setConfirm] = useState(false)
  const families = useLoad(() => rpc<any[]>('list_families', { p_org: s.org }), [s.org])
  const found = useLoad(() => (q.trim().length >= 2 ? rpc<any[]>('list_products', { p_org: s.org, p_search: q.trim(), p_include_inactive: false }) : Promise.resolve([])), [s.org, q])

  const body = useMemo(() => ({
    id: promo.id, name: name.trim(), starts_on: from, ends_on: to,
    from_time: hours ? fromTime : null, to_time: hours ? toTime : null, days,
    scope, product_ids: scope === 'products' ? products.map((p) => p.id) : [], family_id: scope === 'family' ? familyId || null : null,
    levels, kind, value: kind === 'x_for_y' ? null : Number(value.replace(',', '.')),
    buy_qty: kind === 'x_for_y' ? Number(buy) : null, pay_qty: kind === 'x_for_y' ? Number(pay) : null,
  }), [promo.id, name, from, to, hours, fromTime, toTime, days, scope, products, familyId, levels, kind, value, buy, pay])

  // What the promotion would do, worked out by the back end before saving (nothing saved).
  const [preview, setPreview] = useState<{ effect?: any; error?: unknown } | null>(null)
  useEffect(() => {
    let live = true
    const timer = window.setTimeout(() => {
      rpc('save_promotion', { p_org: s.org, p_promo: { ...body, name: body.name || '—', dry_run: true } })
        .then((r: any) => { if (live) setPreview({ effect: r.effect }) })
        .catch((error) => { if (live) setPreview({ error }) })
    }, 350)
    return () => { live = false; window.clearTimeout(timer) }
  }, [body, s.org])
  const under = Number(preview?.effect?.under ?? 0)
  useEffect(() => { if (under === 0) setConfirm(false) }, [under])

  const save = () => void run(async () => {
    await rpc('save_promotion', { p_org: s.org, p_promo: { ...body, confirm_below_cost: confirm } })
    onSaved()
  }, t('promo.saved_done'))

  const oneProduct = kind !== 'percent'
  const blocked = !body.name || (under > 0 && (!owner || !confirm)) || !!preview?.error
  const toggle = <V,>(list: V[], v: V) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v])

  return (
    <Modal wide title={promo.id ? t('promo.edit_title') : t('promo.new_title')} onClose={onClose}
      footer={<>
        <Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
        <Button busy={busy} disabled={blocked} onClick={save} data-testid="promo-save">{t('common.save')}</Button>
      </>}>
      <div className="space-y-4" data-testid="promo-form">
        <Field label={t('promo.name')}><input className="input" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} placeholder={t('promo.name_hint')} /></Field>

        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('promo.from')}><input className="input" type="date" dir="ltr" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
          <Field label={t('promo.to')}><input className="input" type="date" dir="ltr" value={to} onChange={(e) => setTo(e.target.value)} /></Field>
        </div>
        <label className="flex items-center gap-2 text-[13.5px] font-bold text-ink">
          <input type="checkbox" checked={hours} onChange={(e) => setHours(e.target.checked)} />{t('promo.hours')}
        </label>
        {hours && (
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('promo.from_time')}><input className="input" type="time" dir="ltr" value={fromTime} onChange={(e) => setFromTime(e.target.value)} /></Field>
            <Field label={t('promo.to_time')}><input className="input" type="time" dir="ltr" value={toTime} onChange={(e) => setToTime(e.target.value)} /></Field>
          </div>
        )}
        <div>
          <div className="mb-1 text-[12.5px] font-bold text-ink">{t('promo.days')}</div>
          <div className="flex flex-wrap gap-1.5">
            {DAYS.map((d) => (
              <button key={d} type="button" aria-pressed={days.includes(d)} onClick={() => setDays(toggle(days, d))}
                className={cx('h-9 min-w-[44px] rounded-btn border px-2 text-[13px] font-bold', days.includes(d) ? 'border-brand bg-brand text-white' : 'border-line text-body')}>{t(`promo.day_${d}`)}</button>
            ))}
          </div>
          <div className="mt-1 text-[12px] text-mute">{t('promo.days_hint')}</div>
        </div>

        <div>
          <div className="mb-1 text-[12.5px] font-bold text-ink">{t('promo.kind')}</div>
          <Seg value={kind} onChange={(k) => { setKind(k); if (k !== 'percent') setScope('products') }} options={[
            { value: 'percent', label: t('promo.kind_percent') }, { value: 'price', label: t('promo.kind_price') }, { value: 'x_for_y', label: t('promo.kind_x_for_y') },
          ]} />
        </div>
        {kind === 'x_for_y' ? (
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('promo.buy')}><input className="input num" inputMode="numeric" dir="ltr" value={buy} onChange={(e) => setBuy(e.target.value)} /></Field>
            <Field label={t('promo.pay')}><input className="input num" inputMode="numeric" dir="ltr" value={pay} onChange={(e) => setPay(e.target.value)} /></Field>
          </div>
        ) : (
          <Field label={kind === 'percent' ? t('promo.value_percent') : t('promo.value_price')}>
            <input className="input num" inputMode="decimal" dir="ltr" value={value} onChange={(e) => setValue(e.target.value)} />
          </Field>
        )}

        <div>
          <div className="mb-1 text-[12.5px] font-bold text-ink">{t('promo.scope')}</div>
          {oneProduct ? <div className="text-[13px] text-body">{t('promo.one_product')}</div> : (
            <Seg value={scope} onChange={setScope} options={[
              { value: 'products', label: t('promo.scope_products') }, { value: 'family', label: t('promo.scope_family') }, { value: 'all', label: t('promo.scope_all') },
            ]} />
          )}
        </div>
        {scope === 'products' && (
          <div className="space-y-2">
            {products.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {products.map((p) => (
                  <span key={p.id} className="inline-flex items-center gap-1 rounded-full bg-brand-tint px-2.5 py-1 text-[12.5px] font-bold text-brand">
                    {nm(p)}<button type="button" aria-label={t('common.remove')} onClick={() => setProducts(products.filter((x) => x.id !== p.id))}><X className="h-3.5 w-3.5" /></button>
                  </span>
                ))}
              </div>
            )}
            {(!oneProduct || products.length === 0) && (
              <div className="relative">
                <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-mute" />
                <input className="input ps-9" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('promo.find_product')} aria-label={t('promo.find_product')} />
              </div>
            )}
            {(found.data ?? []).length > 0 && (
              <ul className="max-h-44 overflow-y-auto rounded-btn border border-line">
                {(found.data ?? []).filter((p) => !products.some((x) => x.id === p.id)).slice(0, 8).map((p) => (
                  <li key={p.id}>
                    <button type="button" data-pick-product={p.name} onClick={() => { setProducts(oneProduct ? [p] : [...products, p]); setQ('') }}
                      className="flex w-full justify-between gap-2 px-3 py-2 text-start text-[13.5px] hover:bg-brand-tint/50">
                      <span className="font-bold text-ink">{nm(p)}</span><span className="num text-body">{money(p.price_detail)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
        {scope === 'family' && (
          <Field label={t('promo.scope_family')}>
            <select className="input" value={familyId} onChange={(e) => setFamilyId(e.target.value)}>
              <option value="">—</option>
              {(families.data ?? []).map((f) => <option key={f.id} value={f.id}>{nm(f)}</option>)}
            </select>
          </Field>
        )}

        <div>
          <div className="mb-1 text-[12.5px] font-bold text-ink">{t('promo.levels')}</div>
          <div className="flex flex-wrap gap-3">
            {LEVELS.map((l) => (
              <label key={l} className="flex items-center gap-1.5 text-[13.5px] text-ink">
                <input type="checkbox" checked={levels.includes(l)} onChange={() => setLevels(levels.includes(l) && levels.length > 1 ? levels.filter((x) => x !== l) : levels.includes(l) ? levels : [...levels, l])} />{t(`level.${l}`)}
              </label>
            ))}
          </div>
          <div className="mt-1 text-[12px] text-mute">{t('promo.levels_hint')}</div>
        </div>

        {preview?.error ? <Note tone="warn">{errorText(preview.error, t, tt)}</Note> : preview?.effect && (
          <div data-testid="promo-preview" className="space-y-2">
            <div className="text-[13px] text-body">{t('promo.preview_count', { n: preview.effect.count })}</div>
            {under > 0 && (
              <div data-testid="promo-under" className="space-y-2">
                <Note tone="bad">{t('promo.under_warning', { n: under })}</Note>
                <ul className="space-y-0.5 text-[12.5px] text-body">
                  {preview.effect.items.filter((x: any) => x.under_cost).slice(0, 6).map((x: any) => (
                    <li key={`${x.product_id}-${x.level}`}>{nm(x)} · {t(`level.${x.level}`)} · <span className="num" dir="ltr">{money(x.before)} → {money(x.after)}{x.cost != null ? ` (${t('promo.cost')} ${money(x.cost)})` : ''}</span></li>
                  ))}
                </ul>
                {owner ? (
                  <label className="flex items-start gap-2 text-[13.5px] font-bold text-bad">
                    <input type="checkbox" data-testid="promo-confirm-under" className="mt-1" checked={confirm} onChange={(e) => setConfirm(e.target.checked)} />{t('promo.under_confirm')}
                  </label>
                ) : <Note tone="warn">{t('promo.under_owner_only')}</Note>}
              </div>
            )}
          </div>
        )}
        <div className="rounded-btn bg-panel px-3 py-2 text-[12.5px] text-body">{t('promo.help_rule')}</div>
      </div>
    </Modal>
  )
}
