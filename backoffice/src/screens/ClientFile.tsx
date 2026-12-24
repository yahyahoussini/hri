// One client's file: the shop and its owner, the contract and the parts taken, the computers,
// what was asked and paid, the codes made, the backups received, and what was done.
import { useState } from 'react'
import { Activity, ArrowLeft, KeyRound, Pencil, Plus, Printer, RefreshCw, Zap } from 'lucide-react'
import { newId } from '../../../src/lib/api'
import { useI18n } from '../../../src/lib/i18n'
import { Badge, Button, Card, Empty, Field, Modal, Note, PageHead, Refused, Spinner, Stat, Toggle, useAction, useLoad } from '../../../src/ui/kit'
import { boToday, isRemote } from '../lib/store'
import {
  ConfirmBox, ContractLine, KINDS, LicenceBadge, Line, METHODS, PARTS, SectionTitle, StateBadge, Tabs, TodoBadge, useBo, type Row,
} from '../ui/bits'
import { BackupImport, BackupList } from './Backups'
import { ShopWatch } from './Watch'
import { CodeSheet, licenceWords, MakeCode, StopBox } from './Licences'
import { JournalLines } from './Journal'
import { ActivateBox } from './Activate'
import { periodsOf, RenewSend } from './RenewSend'
import { ReceiptBox } from '../ui/Receipt'

const DETAILS = ['shop_name', 'owner_name', 'phone', 'whatsapp', 'email', 'city', 'address', 'ice'] as const

const pick = (c: Row) => Object.fromEntries([...DETAILS, 'notes'].map((k) => [k, c[k] ?? ''])) as Record<string, string>

/** The contract as the form edits it. */
interface Contract { kind: string; price: string; started_on: string; paid_until: string; grace_days: string; tills: string; service_until: string; modules: string[]; charge: boolean }
const contractOf = (c: Row | null): Contract => c ? {
  kind: c.kind, price: String(c.price ?? 0), started_on: c.started_on ?? boToday(), paid_until: c.paid_until ?? '', grace_days: String(c.grace_days ?? 7),
  tills: String(c.tills ?? 1), service_until: c.service_until ?? '', modules: [...(c.modules ?? PARTS)], charge: true,
} : { kind: 'trial', price: '0', started_on: boToday(), paid_until: '', grace_days: '7', tills: '1', service_until: '', modules: [...PARTS], charge: true }
const contractOut = (f: Contract) => ({
  kind: f.kind, price: f.kind === 'trial' ? 0 : Number(f.price || 0), started_on: f.started_on, paid_until: f.kind === 'lifetime' ? null : f.paid_until || null,
  grace_days: Number(f.grace_days || 0), tills: Number(f.tills || 1), service_until: f.kind === 'lifetime' ? f.service_until || null : null,
  modules: f.modules, charge: f.charge,
})

function ContractFields({ f, set, before }: { f: Contract; set: (f: Contract) => void; before: string | null }) {
  const { t } = useI18n()
  const up = (k: keyof Contract, v: any) => set({ ...f, [k]: v })
  return (
    <div className="space-y-3">
      <Field label={t('bo.contract.kind')}>
        <select className="input" value={f.kind} onChange={(e) => set({ ...f, kind: e.target.value, paid_until: '', started_on: e.target.value === before ? f.started_on : boToday() })}>
          {KINDS.map((k) => <option key={k} value={k}>{t(`bo.kind.${k}`)}</option>)}
        </select>
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        {f.kind !== 'trial' && (
          <Field label={t(`bo.contract.price_${f.kind}`)} hint={t('bo.contract.price_hint')}>
            <input className="input" type="number" min={0} step="0.01" inputMode="decimal" value={f.price} onChange={(e) => up('price', e.target.value)} />
          </Field>
        )}
        <Field label={t('bo.contract.started_on')}><input className="input" type="date" value={f.started_on} onChange={(e) => up('started_on', e.target.value)} /></Field>
        {f.kind !== 'lifetime' && (
          <Field label={t('bo.contract.paid_until')} hint={t('bo.contract.paid_until_hint')}>
            <input className="input" type="date" value={f.paid_until} onChange={(e) => up('paid_until', e.target.value)} />
          </Field>
        )}
        {f.kind === 'lifetime' && (
          <Field label={t('bo.contract.service_until')}><input className="input" type="date" value={f.service_until} onChange={(e) => up('service_until', e.target.value)} /></Field>
        )}
        {f.kind !== 'lifetime' && (
          <Field label={t('bo.contract.grace_days')}><input className="input" type="number" min={0} max={60} value={f.grace_days} onChange={(e) => up('grace_days', e.target.value)} /></Field>
        )}
        <Field label={t('bo.contract.tills')}><input className="input" type="number" min={1} max={50} value={f.tills} onChange={(e) => up('tills', e.target.value)} /></Field>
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
      {f.kind !== 'trial' && f.kind !== before && Number(f.price) > 0 && (
        <label className="flex items-center gap-2 text-[13.5px] text-ink">
          <input type="checkbox" checked={f.charge} onChange={(e) => up('charge', e.target.checked)} />{t('bo.contract.charge_now')}
        </label>
      )}
    </div>
  )
}

/** A new client, or the details of an existing one. */
export function ClientForm({ client, onClose, onSaved }: { client?: Row; onClose: () => void; onSaved: (id: string) => void }) {
  const { t } = useI18n()
  const s = useBo()
  const act = useAction()
  const [f, setF] = useState<Record<string, string>>(client ? pick(client) : pick({}))
  const [c, setC] = useState<Contract>(contractOf(null))
  const withContract = !client && s.can('contract')
  const save = () => act.run(async () => {
    const r = await s.api<{ id: string }>('bo_client_save', { p_client: { ...f, id: client?.id ?? newId() }, p_contract: withContract ? contractOut(c) : null })
    onSaved(r.id)
  }, t('bo.common.saved'))
  return (
    <Modal wide title={client ? t('bo.client.edit') : t('bo.clients.new')} onClose={onClose} footer={
      <>
        <Button variant="ghost" onClick={onClose}>{t('bo.common.cancel')}</Button>
        <Button busy={act.busy} disabled={f.shop_name.trim().length < 2} onClick={save}>{t('bo.common.save')}</Button>
      </>
    }>
      <div className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          {DETAILS.map((k) => (
            <Field key={k} label={t(`bo.client.${k}`)}>
              <input className="input" name={k} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} autoFocus={k === 'shop_name'}
                type={k === 'email' ? 'email' : k === 'phone' || k === 'whatsapp' ? 'tel' : 'text'} />
            </Field>
          ))}
        </div>
        <Field label={t('bo.client.notes')}><textarea className="input h-20" value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
        {withContract && (<><SectionTitle>{t('bo.client.contract')}</SectionTitle><ContractFields f={c} set={setC} before={null} /></>)}
      </div>
    </Modal>
  )
}

function ContractForm({ client, onClose, onSaved }: { client: Row; onClose: () => void; onSaved: () => void }) {
  const { t } = useI18n()
  const s = useBo()
  const act = useAction()
  const [c, setC] = useState<Contract>(contractOf(client))
  const save = () => act.run(async () => {
    await s.api('bo_client_save', { p_client: { ...pick(client), id: client.id }, p_contract: contractOut(c) })
    onSaved()
  }, t('bo.common.saved'))
  return (
    <Modal wide title={t('bo.contract.title')} sub={client.shop_name} onClose={onClose} footer={
      <>
        <Button variant="ghost" onClick={onClose}>{t('bo.common.cancel')}</Button>
        <Button busy={act.busy} onClick={save}>{t('bo.common.save')}</Button>
      </>
    }>
      <div className="space-y-3">
        <ContractFields f={c} set={setC} before={client.kind} />
        {client.licence_status !== 'none' && <Note tone="brand">{t('bo.contract.new_code')}</Note>}
      </div>
    </Modal>
  )
}

function DeviceForm({ client, device, count, onClose, onSaved }: { client: Row; device?: Row; count: number; onClose: () => void; onSaved: () => void }) {
  const { t } = useI18n()
  const s = useBo()
  const act = useAction()
  const [code, setCode] = useState(device?.code ?? '')
  const [name, setName] = useState(device ? device.name ?? '' : t('bo.device.default_name', { n: count + 1 }))
  const save = () => act.run(async () => {
    await s.api('bo_device_save', { p_client: client.id, p_code: code, p_name: name, p_id: device?.id ?? null })
    onSaved()
  }, t('bo.common.saved'))
  return (
    <Modal title={device ? t('bo.device.edit') : t('bo.device.add')} sub={client.shop_name} onClose={onClose} footer={
      <>
        <Button variant="ghost" onClick={onClose}>{t('bo.common.cancel')}</Button>
        <Button busy={act.busy} disabled={code.replace(/[^A-Za-z0-9]/g, '').length !== 8} onClick={save}>{t('bo.common.save')}</Button>
      </>
    }>
      <div className="space-y-3">
        <Field label={t('bo.device.code')} hint={t('bo.device.code_hint')}>
          <input className="input font-mono uppercase" dir="ltr" value={code} onChange={(e) => setCode(e.target.value)} placeholder="ABCD-2345" autoFocus />
        </Field>
        <Field label={t('bo.device.name')}><input className="input" value={name} onChange={(e) => setName(e.target.value)} /></Field>
      </div>
    </Modal>
  )
}

function PaymentForm({ client, onClose, onSaved, onRenew, onReceipt }: {
  client: Row; onClose: () => void; onSaved: () => void; onRenew: (fresh: Row) => void; onReceipt: (id: string) => void
}) {
  const { t, money, date } = useI18n()
  const s = useBo()
  const act = useAction()
  const [id] = useState(newId)
  const [amount, setAmount] = useState(String(Number(client.owed) > 0 ? client.owed : client.price || ''))
  const [method, setMethod] = useState('cash')
  const [on, setOn] = useState(boToday())
  const [note, setNote] = useState('')
  // Once recorded: the receipt, and for a subscription the renewal this payment already covers.
  const [done, setDone] = useState<{ receipt_no: string; fresh: Row; preview: Row | null } | null>(null)
  const [renewed, setRenewed] = useState(false)
  const save = () => act.run(async () => {
    const r = await s.api<Row>('bo_payment_record', { p_client: client.id, p_payment: { id, amount: Number(amount), method, paid_on: on, note } })
    const fresh = (await s.api<Row>('bo_client', { p_id: client.id })).client
    const covers = (fresh.kind === 'monthly' || fresh.kind === 'yearly') && !fresh.lost_on && Number(fresh.price) > 0
      && Number(fresh.credit ?? 0) >= Number(fresh.price) && s.can('contract')
    const preview = covers ? await s.api<Row>('bo_renew_preview', { p_client: client.id, p_periods: periodsOf(fresh) }) : null
    setDone({ receipt_no: r.receipt_no, fresh, preview })
    onSaved()
  }, t('bo.money.recorded'))
  const renewOnly = () => act.run(async () => {
    await s.api('bo_renew', { p_client: client.id, p_periods: periodsOf(done!.fresh) })
    setRenewed(true)
    onSaved()
  }, t('bo.renew.done'))

  if (done) {
    const n = periodsOf(done.fresh)
    return (
      <Modal title={t('bo.pay.recorded_title', { no: done.receipt_no })} sub={client.shop_name} onClose={onClose} footer={<Button variant="ghost" onClick={onClose}>{t('bo.common.close')}</Button>}>
        <div className="space-y-3">
          <Button variant="secondary" icon={<Printer className="h-4 w-4" />} onClick={() => onReceipt(id)}>{t('bo.receipt.print')}</Button>
          {done.preview && !renewed && (
            <div className="space-y-2 rounded-card border border-brand-lav bg-brand-tint p-3" data-testid="pay-renew">
              <p className="text-[13.5px] font-semibold text-ink">
                {t(done.fresh.kind === 'yearly' ? 'bo.pay.covers_years' : 'bo.pay.covers_months', { n, date: date(done.preview.until) })}
              </p>
              {s.can('licences.sign')
                ? <Button icon={<RefreshCw className="h-4 w-4" />} onClick={() => onRenew(done.fresh)}>{t('bo.due.renew_send')}</Button>
                : <Button busy={act.busy} icon={<RefreshCw className="h-4 w-4" />} onClick={renewOnly}>{t('bo.renew.go')}</Button>}
            </div>
          )}
          {renewed && <Note tone="ok">{t('bo.renew.done')}</Note>}
        </div>
      </Modal>
    )
  }
  return (
    <Modal title={t('bo.money.record')} sub={`${client.shop_name} · ${t('bo.money.owed_now', { amount: money(client.owed) })}`} onClose={onClose} footer={
      <>
        <Button variant="ghost" onClick={onClose}>{t('bo.common.cancel')}</Button>
        <Button busy={act.busy} disabled={!(Number(amount) > 0)} onClick={save}>{t('bo.common.save')}</Button>
      </>
    }>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t('bo.money.amount')}><input className="input" type="number" name="amount" min={0} step="0.01" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} autoFocus /></Field>
        <Field label={t('bo.money.method')}>
          <select className="input" value={method} onChange={(e) => setMethod(e.target.value)}>
            {METHODS.map((m) => <option key={m} value={m}>{t(`bo.method.${m}`)}</option>)}
          </select>
        </Field>
        <Field label={t('bo.money.paid_on')}><input className="input" type="date" max={boToday()} value={on} onChange={(e) => setOn(e.target.value)} /></Field>
        <Field label={t('bo.money.note')}><input className="input" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      </div>
    </Modal>
  )
}

function ExtraForm({ client, onClose, onSaved }: { client: Row; onClose: () => void; onSaved: () => void }) {
  const { t } = useI18n()
  const s = useBo()
  const act = useAction()
  const [amount, setAmount] = useState('')
  const [note, setNote] = useState('')
  const save = () => act.run(async () => {
    await s.api('bo_charge_add', { p_client: client.id, p_charge: { amount: Number(amount), note } })
    onSaved()
  }, t('bo.common.saved'))
  return (
    <Modal title={t('bo.money.extra')} sub={client.shop_name} onClose={onClose} footer={
      <>
        <Button variant="ghost" onClick={onClose}>{t('bo.common.cancel')}</Button>
        <Button busy={act.busy} disabled={!(Number(amount) > 0) || note.trim().length < 2} onClick={save}>{t('bo.common.save')}</Button>
      </>
    }>
      <div className="space-y-3">
        <Field label={t('bo.money.amount')}><input className="input" type="number" min={0} step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} autoFocus /></Field>
        <Field label={t('bo.money.extra_what')} hint={t('bo.money.extra_hint')}><input className="input" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      </div>
    </Modal>
  )
}

function RenewForm({ client, onClose, onSaved }: { client: Row; onClose: () => void; onSaved: () => void }) {
  const { t, money, date } = useI18n()
  const s = useBo()
  const act = useAction()
  // What is already paid ahead is proposed: its periods, and no second payment to note.
  const ahead = Number(client.price) > 0 && Number(client.credit ?? 0) >= Number(client.price)
  const [periods, setPeriods] = useState(() => (ahead ? periodsOf(client) : 1))
  const [amount, setAmount] = useState<string | null>(null)
  const [paid, setPaid] = useState(!ahead)
  const [method, setMethod] = useState('cash')
  const [id] = useState(newId)
  const preview = useLoad(() => s.api<Row>('bo_renew_preview', { p_client: client.id, p_periods: periods }), [periods])
  const price = amount ?? String(preview.data?.amount ?? '')
  const save = () => act.run(async () => {
    await s.api('bo_renew', { p_client: client.id, p_periods: periods, p_amount: Number(price || 0),
      p_payment: paid && Number(price) > 0 ? { id, amount: Number(price), method, paid_on: boToday() } : null })
    onSaved()
  }, t('bo.renew.done'))
  return (
    <Modal title={t('bo.renew.title')} sub={client.shop_name} onClose={onClose} footer={
      <>
        <Button variant="ghost" onClick={onClose}>{t('bo.common.cancel')}</Button>
        <Button busy={act.busy} disabled={!preview.data} onClick={save}>{t('bo.renew.go')}</Button>
      </>
    }>
      <div className="space-y-3">
        <Field label={t(client.kind === 'yearly' ? 'bo.renew.years' : 'bo.renew.months')}>
          <input className="input" type="number" min={1} max={60} value={periods} onChange={(e) => { setPeriods(Math.max(1, Math.min(60, Number(e.target.value) || 1))); setAmount(null) }} />
        </Field>
        {preview.error ? <Refused error={preview.error} /> : preview.data && (
          <Note tone="brand">
            {t('bo.renew.preview', { from: date(preview.data.from), until: date(preview.data.until), amount: money(preview.data.amount) })}
            {preview.data.restart && ` ${t('bo.renew.restart')}`}
          </Note>
        )}
        <Field label={t('bo.renew.amount')} hint={t('bo.contract.price_hint')}>
          <input className="input" type="number" min={0} step="0.01" value={price} onChange={(e) => setAmount(e.target.value)} />
        </Field>
        <label className="flex items-center gap-2 text-[13.5px] text-ink"><input type="checkbox" checked={paid} onChange={(e) => setPaid(e.target.checked)} />{t('bo.renew.paid_now')}</label>
        {paid && (
          <Field label={t('bo.money.method')}>
            <select className="input" value={method} onChange={(e) => setMethod(e.target.value)}>
              {METHODS.map((m) => <option key={m} value={m}>{t(`bo.method.${m}`)}</option>)}
            </select>
          </Field>
        )}
      </div>
    </Modal>
  )
}

function ConsentForm({ client, onClose, onSaved }: { client: Row; onClose: () => void; onSaved: () => void }) {
  const { t } = useI18n()
  const s = useBo()
  const act = useAction()
  const [on, setOn] = useState(boToday())
  const [how, setHow] = useState('')
  const save = () => act.run(async () => {
    await s.api('bo_client_consent', { p_client: client.id, p_on: on, p_how: how })
    onSaved()
  }, t('bo.common.saved'))
  return (
    <Modal title={t('bo.consent.title')} sub={client.shop_name} onClose={onClose} footer={
      <>
        <Button variant="ghost" onClick={onClose}>{t('bo.common.cancel')}</Button>
        <Button busy={act.busy} disabled={how.trim().length < 2} onClick={save}>{t('bo.common.save')}</Button>
      </>
    }>
      <div className="space-y-3">
        <p className="text-[13.5px] text-body">{t('bo.consent.explain')}</p>
        <Field label={t('bo.consent.on')}><input className="input" type="date" max={boToday()} value={on} onChange={(e) => setOn(e.target.value)} /></Field>
        <Field label={t('bo.consent.how')} hint={t('bo.consent.how_hint')}><input className="input" value={how} onChange={(e) => setHow(e.target.value)} autoFocus /></Field>
      </div>
    </Modal>
  )
}

type Tab = 'file' | 'devices' | 'money' | 'licences' | 'backups' | 'journal'
type Box = null | 'details' | 'contract' | 'device' | 'payment' | 'extra' | 'renew' | 'consent' | 'consent_off' | 'make' | 'lost' | 'back' | 'remove' | 'import' | 'activate'

export function ClientFile({ id }: { id: string }) {
  const { t, money, date } = useI18n()
  const s = useBo()
  const q = useLoad(() => s.api<Row>('bo_client', { p_id: id }), [id])
  const [tab, setTab] = useState<Tab>('file')
  const [box, setBox] = useState<Box>(null)
  const [device, setDevice] = useState<Row | undefined>()
  const [code, setCode] = useState<Row | null>(null)
  const [stop, setStop] = useState<Row | null>(null)
  const [cancelling, setCancelling] = useState<Row | null>(null)
  const [voiding, setVoiding] = useState<Row | null>(null)
  const [removingDevice, setRemovingDevice] = useState<Row | null>(null)
  const [renewing, setRenewing] = useState<Row | null>(null)
  const [receipt, setReceipt] = useState<string | null>(null)
  const [watching, setWatching] = useState(false)

  if (q.error) return <Refused error={q.error} />
  if (!q.data) return <Spinner />
  const { client: c, devices, charges, payments, licences, backups, journal } = q.data
  const close = () => setBox(null)
  const saved = () => { setBox(null); q.reload() }
  const sub = c.kind === 'monthly' || c.kind === 'yearly'

  const tabs: Array<{ value: Tab; label: string; count?: number }> = [
    { value: 'file', label: t('bo.client.tab_file') },
    { value: 'devices', label: t('bo.client.tab_devices'), count: devices.length },
    ...(charges ? [{ value: 'money' as Tab, label: t('bo.client.tab_money') }] : []),
    ...(licences ? [{ value: 'licences' as Tab, label: t('bo.client.tab_licences'), count: licences.length }] : []),
    { value: 'backups', label: t('bo.client.tab_backups'), count: backups.length },
    { value: 'journal', label: t('bo.client.tab_journal') },
  ]

  return (
    <div>
      <button type="button" onClick={() => s.go('clients')} className="mb-3 inline-flex items-center gap-1.5 text-[13px] font-bold text-body hover:text-brand">
        <ArrowLeft className="h-4 w-4 rtl:rotate-180" />{t('bo.nav.clients')}
      </button>
      <PageHead title={c.shop_name}
        sub={<span className="inline-flex flex-wrap items-center gap-2"><StateBadge state={c.state} /><TodoBadge todo={c.todo} />{c.is_demo && <Badge>{t('bo.demo.badge')}</Badge>}<span>{[c.owner_name, c.city].filter(Boolean).join(' · ')}</span></span>}
        actions={<>
          {s.can('licences.sign') && !c.lost_on && <Button icon={<Zap className="h-4 w-4" />} onClick={() => setBox('activate')}>{t('bo.activate.open')}</Button>}
          {s.can('licences.sign') && !c.lost_on && <Button variant="secondary" icon={<KeyRound className="h-4 w-4" />} onClick={() => setBox('make')}>{t('bo.code.make')}</Button>}
          {s.can('contract') && sub && !c.lost_on && <Button variant="secondary" icon={<RefreshCw className="h-4 w-4" />} onClick={() => setBox('renew')}>{t('bo.renew.title')}</Button>}
          {s.can('payments') && <Button variant="secondary" onClick={() => setBox('payment')}>{t('bo.money.record')}</Button>}
          {isRemote() && <Button variant="secondary" icon={<Activity className="h-4 w-4" />} onClick={() => setWatching(true)}>{t('bo.watch.open_file')}</Button>}
        </>} />

      {c.licence_status === 'outdated' && s.can('licences') && <div className="mb-3"><Note tone="warn">{t(s.can('licences.sign') ? 'bo.client.outdated' : 'bo.client.outdated_ask')}</Note></div>}
      {c.lost_on && <div className="mb-3"><Note tone="bad">{t('bo.client.lost_note', { date: date(c.lost_on), reason: c.lost_reason ?? '—' })}</Note></div>}

      <Tabs value={tab} onChange={setTab} options={tabs} />

      {tab === 'file' && (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card className="p-4">
            <SectionTitle right={s.can('clients.write') && <Button size="sm" variant="soft" icon={<Pencil className="h-3.5 w-3.5" />} onClick={() => setBox('details')}>{t('bo.common.edit')}</Button>}>{t('bo.client.details')}</SectionTitle>
            {DETAILS.filter((k) => k !== 'shop_name').map((k) => <Line key={k} label={t(`bo.client.${k}`)}>{c[k] || '—'}</Line>)}
            {c.notes && <p className="mt-2 whitespace-pre-wrap break-words rounded-btn bg-panel p-3 text-[13.5px] text-body">{c.notes}</p>}
          </Card>
          <div className="space-y-4">
            <Card className="p-4">
              <SectionTitle right={s.can('contract') && <Button size="sm" variant="soft" icon={<Pencil className="h-3.5 w-3.5" />} onClick={() => setBox('contract')}>{t('bo.common.edit')}</Button>}>{t('bo.client.contract')}</SectionTitle>
              <Line label={t('bo.contract.kind')}><ContractLine c={c} /></Line>
              {c.price !== undefined && c.kind !== 'trial' && <Line label={t(`bo.contract.price_${c.kind}`)}>{money(c.price)}</Line>}
              <Line label={t('bo.contract.started_on')}>{date(c.started_on)}</Line>
              {c.kind !== 'lifetime' && <Line label={t('bo.contract.grace_days')}>{t('bo.common.days', { n: c.grace_days })}</Line>}
              {c.kind === 'lifetime' && <Line label={t('bo.contract.service_until')}>{c.service_until ? date(c.service_until) : '—'}</Line>}
              <Line label={t('bo.contract.tills')}>{c.tills}</Line>
              <Line label={t('bo.contract.parts')}>
                <span className="flex flex-wrap justify-end gap-1">{PARTS.map((p) => <Badge key={p} tone={c.modules.includes(p) ? 'brand' : 'neutral'}>{c.modules.includes(p) ? '' : '× '}{t(`bo.part.${p}`)}</Badge>)}</span>
              </Line>
              {s.can('licences') && <Line label={t('bo.client.code')}>{t(`bo.licstat.${c.licence_status}`)}</Line>}
            </Card>
            <Card className="p-4">
              <SectionTitle>{t('bo.consent.title')}</SectionTitle>
              {c.consent_on
                ? <p className="text-[13.5px] text-body">{t('bo.consent.given', { date: date(c.consent_on), how: c.consent_how ?? '' })}</p>
                : <p className="text-[13.5px] text-body">{t('bo.consent.none')}</p>}
              {s.can('clients.write') && (
                <div className="mt-2">{c.consent_on
                  ? <Button size="sm" variant="ghost" onClick={() => setBox('consent_off')}>{t('bo.consent.withdraw')}</Button>
                  : <Button size="sm" variant="soft" onClick={() => setBox('consent')}>{t('bo.consent.record')}</Button>}</div>
              )}
            </Card>
            {(s.can('contract') || s.can('accounts')) && (
              <div className="flex flex-wrap gap-2">
                {s.can('contract') && (c.lost_on
                  ? <Button size="sm" variant="secondary" onClick={() => setBox('back')}>{t('bo.client.back')}</Button>
                  : <Button size="sm" variant="ghost" onClick={() => setBox('lost')}>{t('bo.client.lost')}</Button>)}
                {s.can('accounts') && <Button size="sm" variant="ghost" onClick={() => setBox('remove')}>{t('bo.client.remove')}</Button>}
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'devices' && (
        <Card className="p-4">
          <SectionTitle right={s.can('clients.write') && <Button size="sm" icon={<Plus className="h-4 w-4" />} onClick={() => { setDevice(undefined); setBox('device') }}>{t('bo.device.add')}</Button>}>{t('bo.client.tab_devices')}</SectionTitle>
          <p className="mb-2 text-[13px] text-body">{t('bo.device.explain')}</p>
          {devices.length === 0 ? <Empty title={t('bo.device.none')} /> : (
            <ul className="divide-y divide-line">
              {devices.map((d: Row) => (
                <li key={d.id} className="flex items-center gap-3 py-2">
                  <span className="font-mono text-[14px] font-bold text-ink" dir="ltr">{d.code}</span>
                  <span className="min-w-0 flex-1 truncate text-[13.5px] text-body">{d.name ?? ''}</span>
                  {s.can('clients.write') && <>
                    <Button size="sm" variant="ghost" onClick={() => { setDevice(d); setBox('device') }}>{t('bo.common.edit')}</Button>
                    <Button size="sm" variant="ghost" onClick={() => setRemovingDevice(d)}>{t('bo.common.remove')}</Button>
                  </>}
                </li>
              ))}
            </ul>
          )}
          {s.can('licences.sign') && devices.length > 0 && <div className="mt-3"><Note tone="brand">{t('bo.device.move')}</Note></div>}
          {s.can('licences') && !s.can('licences.sign') && devices.length > 0 && <div className="mt-3"><Note tone="brand">{t('bo.code.owner_only')}</Note></div>}
        </Card>
      )}

      {tab === 'money' && charges && payments && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat label={t('bo.money.charged')} value={money(c.charged)} />
            <Stat label={t('bo.money.paid')} value={money(c.paid)} />
            <Stat tone={Number(c.owed) > 0 ? 'brand' : undefined} label={t('bo.money.owed')} value={money(c.owed)} sub={c.owed_since ? t('bo.money.since', { date: date(c.owed_since) }) : undefined} />
            <Stat label={t('bo.money.credit')} value={money(c.credit)} />
          </div>
          {c.pay_late && <Note tone="bad">{t('bo.money.late_note', { amount: money(c.owed), date: date(c.owed_since) })}</Note>}
          <Card className="p-4">
            <SectionTitle right={s.can('payments') && <Button size="sm" variant="soft" icon={<Plus className="h-4 w-4" />} onClick={() => setBox('extra')}>{t('bo.money.extra')}</Button>}>{t('bo.money.charges')}</SectionTitle>
            {charges.length === 0 ? <div className="text-[13.5px] text-mute">{t('bo.money.no_charges')}</div> : (
              <div className="overflow-x-auto"><table className="w-full min-w-[520px] text-[13.5px]"><tbody>
                {charges.map((ch: Row) => (
                  <tr key={ch.id} className={`border-b border-line last:border-b-0 ${ch.cancelled ? 'text-mute line-through' : 'text-ink'}`}>
                    <td className="py-2">{date(ch.charged_on)}</td>
                    <td className="py-2">{t(`bo.charge.${ch.kind}`)}{ch.period_from && ch.period_to ? ` · ${date(ch.period_from)} → ${date(ch.period_to)}` : ''}{ch.note ? ` · ${ch.note}` : ''}</td>
                    <td className="num py-2 text-end font-bold">{money(ch.amount)}</td>
                    <td className="py-2 text-end">{!ch.cancelled && s.can('payments') && <Button size="sm" variant="ghost" onClick={() => setCancelling(ch)}>{t('bo.money.cancel_charge')}</Button>}</td>
                  </tr>
                ))}
              </tbody></table></div>
            )}
          </Card>
          <Card className="p-4">
            <SectionTitle right={s.can('payments') && <Button size="sm" icon={<Plus className="h-4 w-4" />} onClick={() => setBox('payment')}>{t('bo.money.record')}</Button>}>{t('bo.money.payments')}</SectionTitle>
            {payments.length === 0 ? <div className="text-[13.5px] text-mute">{t('bo.money.no_payments')}</div> : (
              <div className="overflow-x-auto"><table className="w-full min-w-[520px] text-[13.5px]"><tbody>
                {payments.map((p: Row) => (
                  <tr key={p.id} className={`border-b border-line last:border-b-0 ${p.voided ? 'text-mute line-through' : 'text-ink'}`}>
                    <td className="py-2">{date(p.paid_on)}</td>
                    <td className="py-2 font-mono text-[12.5px]" dir="ltr">{p.receipt_no}</td>
                    <td className="py-2">{t(`bo.method.${p.method}`)}{p.note ? ` · ${p.note}` : ''}{p.voided && p.void_reason ? ` · ${p.void_reason}` : ''}</td>
                    <td className="num py-2 text-end font-bold">{money(p.amount)}</td>
                    <td className="py-2 text-end">
                      {s.can('payments') && <Button size="sm" variant="ghost" icon={<Printer className="h-4 w-4" />} onClick={() => setReceipt(p.id)}>{t('bo.receipt.short')}</Button>}
                      {!p.voided && s.can('payments.void') && <Button size="sm" variant="ghost" onClick={() => setVoiding(p)}>{t('bo.money.void')}</Button>}
                    </td>
                  </tr>
                ))}
              </tbody></table></div>
            )}
          </Card>
        </div>
      )}

      {tab === 'licences' && licences && (
        <Card className="p-4">
          <SectionTitle right={!c.lost_on && s.can('licences.sign') && <Button size="sm" icon={<KeyRound className="h-4 w-4" />} onClick={() => setBox('make')}>{t('bo.code.make')}</Button>}>{t('bo.client.tab_licences')}</SectionTitle>
          {!s.can('licences.sign') && <div className="mb-2"><Note tone="brand">{t('bo.code.owner_only')}</Note></div>}
          {licences.length === 0 ? <Empty title={t('bo.licences.empty')} sub={t('bo.licences.empty_sub')} /> : (
            <ul className="divide-y divide-line">
              {licences.map((l: Row) => (
                <li key={l.id} className="flex flex-wrap items-center gap-3 py-2.5">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2"><span className="font-bold text-ink">{l.id}</span><LicenceBadge status={l.status} />
                      <span className="text-[12px] text-mute">{t(`bo.reason.${l.reason}`)} · {date(l.made_at)} · {l.made_by_name ?? ''}</span></div>
                    <div className="text-[13px] text-body">{licenceWords(t, date, l)}</div>
                    <div className="text-[12px] text-mute">{l.sent_at ? `${t(`bo.sent.${l.sent_how}`)} · ${date(l.sent_at)}` : t('bo.licences.not_sent')}</div>
                  </div>
                  <Button size="sm" variant="soft" onClick={() => setCode(l)}>{t('bo.licences.show')}</Button>
                  {s.can('stoplist') && (l.stopped_at
                    ? <Button size="sm" variant="secondary" onClick={() => setStop(l)}>{t('bo.licences.resume')}</Button>
                    : l.status !== 'replaced' && <Button size="sm" variant="ghost" onClick={() => setStop(l)}>{t('bo.licences.stop')}</Button>)}
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}

      {tab === 'backups' && (
        <Card className="p-4">
          <SectionTitle right={s.can('backups.write') && <Button size="sm" icon={<Plus className="h-4 w-4" />} onClick={() => setBox('import')}>{t('bo.backups.import')}</Button>}>{t('bo.client.tab_backups')}</SectionTitle>
          {!c.consent_on && <div className="mb-2"><Note tone="warn">{t('bo.backups.no_agreement')}</Note></div>}
          <BackupList rows={backups.map((b: Row) => ({ ...b, shop_name: c.shop_name, agreed: !!c.consent_on }))} onChange={q.reload} />
        </Card>
      )}

      {tab === 'journal' && <Card className="p-4"><JournalLines lines={journal} /></Card>}

      {box === 'details' && <ClientForm client={c} onClose={close} onSaved={saved} />}
      {box === 'contract' && <ContractForm client={c} onClose={close} onSaved={saved} />}
      {box === 'device' && <DeviceForm client={c} device={device} count={devices.length} onClose={close} onSaved={saved} />}
      {box === 'payment' && <PaymentForm client={c} onClose={close} onSaved={q.reload}
        onRenew={(fresh) => { setBox(null); setRenewing(fresh) }} onReceipt={setReceipt} />}
      {renewing && <RenewSend client={renewing} renew onClose={() => setRenewing(null)} onDone={q.reload} />}
      {receipt && <ReceiptBox paymentId={receipt} onClose={() => setReceipt(null)} />}
      {box === 'extra' && <ExtraForm client={c} onClose={close} onSaved={saved} />}
      {box === 'renew' && <RenewForm client={c} onClose={close} onSaved={() => { saved(); if (s.can('licences.sign')) setBox('make') }} />}
      {box === 'consent' && <ConsentForm client={c} onClose={close} onSaved={saved} />}
      {box === 'make' && <MakeCode client={c} devices={devices} onClose={close} onMade={(l) => { setBox(null); q.reload(); setCode(l) }} />}
      {box === 'activate' && <ActivateBox client={c} onClose={close} onDone={q.reload} />}
      {box === 'import' && <BackupImport client={c} onClose={close} onDone={saved} />}
      {watching && <ShopWatch id={c.id} onClose={() => setWatching(false)} onChanged={q.reload} />}
      {box === 'consent_off' && <ConfirmBox title={t('bo.consent.withdraw')} text={t('bo.consent.withdraw_text')} okLabel={t('bo.consent.withdraw')} danger onClose={close}
        onOk={async () => { await s.api('bo_client_consent', { p_client: c.id, p_on: null, p_how: null }); q.reload() }} />}
      {box === 'lost' && <ConfirmBox title={t('bo.client.lost')} text={t('bo.client.lost_text')} reason okLabel={t('bo.client.lost')} danger onClose={close}
        onOk={async (why) => { await s.api('bo_client_lost', { p_id: c.id, p_reason: why }); q.reload() }} />}
      {box === 'back' && <ConfirmBox title={t('bo.client.back')} okLabel={t('bo.client.back')} onClose={close}
        onOk={async () => { await s.api('bo_client_back', { p_id: c.id }); q.reload() }} />}
      {box === 'remove' && <ConfirmBox title={t('bo.client.remove')} text={t('bo.client.remove_text')} okLabel={t('bo.client.remove')} danger onClose={close}
        onOk={async () => { await s.api('bo_client_remove', { p_id: c.id }); s.go('clients') }} />}
      {removingDevice && <ConfirmBox title={t('bo.device.remove', { code: removingDevice.code })} okLabel={t('bo.common.remove')} danger onClose={() => setRemovingDevice(null)}
        onOk={async () => { await s.api('bo_device_remove', { p_id: removingDevice.id }); q.reload() }} />}
      {cancelling && <ConfirmBox title={t('bo.money.cancel_charge')} reason okLabel={t('bo.money.cancel_charge')} danger onClose={() => setCancelling(null)}
        onOk={async (why) => { await s.api('bo_charge_cancel', { p_id: cancelling.id, p_reason: why }); q.reload() }} />}
      {voiding && <ConfirmBox title={t('bo.money.void_title', { no: voiding.receipt_no })} reason okLabel={t('bo.money.void')} danger onClose={() => setVoiding(null)}
        onOk={async (why) => { await s.api('bo_payment_void', { p_id: voiding.id, p_reason: why }); q.reload() }} />}
      {code && <CodeSheet licence={code} client={c} onClose={() => setCode(null)} onSent={q.reload} />}
      {stop && <StopBox licence={stop} onClose={() => setStop(null)} onDone={q.reload} />}
    </div>
  )
}
