// Équipe & accès: who works in the shop, with which of the three roles, what
// each role may do (the owner can tune it), and the journal of sensitive actions.
import { useState } from 'react'
import { KeyRound, Lock, MailPlus, RotateCcw, ScrollText, Settings2, ShieldCheck, UserRoundX } from 'lucide-react'
import { rpc } from '../lib/api'
import { useI18n } from '../lib/i18n'
import { useSession } from '../lib/session'
import type { Role } from '../lib/types'
import { Badge, Button, Card, Empty, Field, Modal, Note, NumPad, PageHead, Refused, Seg, Spinner, Toggle, cx, useAction, useLoad } from '../ui/kit'

type Tab = 'members' | 'rights' | 'journal' | 'shop'
const ROLE_TONE = { owner: 'brand', gerant: 'ok', caissier: 'neutral' } as const

export default function Team() {
  const { t } = useI18n()
  const s = useSession()
  const [tab, setTab] = useState<Tab>('members')
  const tabs: Array<{ value: Tab; label: string }> = [
    { value: 'members', label: t('team.tab_members') },
    { value: 'rights', label: t('team.tab_rights') },
    ...(s.can('audit.view') ? [{ value: 'journal' as Tab, label: t('team.tab_journal') }] : []),
    ...(s.can('org.manage') ? [{ value: 'shop' as Tab, label: t('team.tab_shop') }] : []),
  ]
  return (
    <div>
      <PageHead kicker={t('team.kicker')} title={t('nav.team')} sub={t('team.sub')} actions={<Seg value={tab} onChange={setTab} options={tabs} />} />
      {tab === 'members' && <Members />}
      {tab === 'rights' && <Rights />}
      {tab === 'journal' && <Journal />}
      {tab === 'shop' && <ShopSettings />}
    </div>
  )
}

// ───────── People ─────────
function Members() {
  const { t, date } = useI18n()
  const s = useSession()
  const { busy, run } = useAction()
  const team = useLoad(() => rpc('list_team', { p_org: s.org }), [s.org])
  const [invite, setInvite] = useState(false)
  const [pin, setPin] = useState(false)
  const all = s.can('team.manage_all')
  const members: any[] = team.data?.members ?? []
  const invitations: any[] = team.data?.invitations ?? []
  const act = (fn: string, args: Record<string, unknown>, ok: string) => run(async () => { await rpc(fn, { p_org: s.org, ...args }); team.reload() }, ok)
  // A gérant manages caissiers only; nobody changes the owner or themselves here.
  const manageable = (m: any) => !m.is_me && m.role !== 'owner' && (m.role === 'caissier' || all)
  return (
    <div className="space-y-4">
      {!s.m.has_pin && s.m.role !== 'caissier' && <Note tone="warn"><div className="flex flex-wrap items-center gap-3"><span>{t('team.no_pin_note')}</span><Button size="sm" onClick={() => setPin(true)}>{t('team.set_pin')}</Button></div></Note>}
      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line p-3">
          <div className="text-[14px] font-extrabold text-ink">{t('team.people', { n: members.length })}</div>
          <div className="flex gap-2">
            {s.m.role !== 'caissier' && <Button size="sm" variant="secondary" icon={<KeyRound className="h-4 w-4" />} onClick={() => setPin(true)}>{s.m.has_pin ? t('team.change_pin') : t('team.set_pin')}</Button>}
            <Button size="sm" icon={<MailPlus className="h-4 w-4" />} onClick={() => setInvite(true)}>{t('team.invite')}</Button>
          </div>
        </div>
        {team.error ? <Refused error={team.error} /> : team.loading && !team.data ? <Spinner /> : (
          <div className="divide-y divide-line">
            {members.map((m) => (
              <div key={m.user_id} className={cx('flex flex-wrap items-center gap-3 px-4 py-3', !m.is_active && 'opacity-60')}>
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-btn border-2 border-brand text-[14px] font-extrabold text-brand">{String(m.full_name ?? m.email ?? '?').slice(0, 1).toUpperCase()}</span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2 text-[14.5px] font-bold text-ink">{m.full_name ?? m.email}{m.is_me && <Badge>{t('team.you')}</Badge>}{!m.is_active && <Badge tone="bad">{t('team.paused')}</Badge>}</div>
                  <div className="truncate text-[12.5px] text-body" dir="ltr">{m.email}</div>
                </div>
                {m.role !== 'caissier' && <Badge tone={m.pin_locked ? 'bad' : m.has_pin ? 'ok' : 'warn'}><KeyRound className="h-3 w-3" />{m.pin_locked ? t('team.pin_locked') : m.has_pin ? t('team.pin_ok') : t('team.pin_missing')}</Badge>}
                {all && manageable(m) ? (
                  <select className="h-9 rounded-btn border border-line bg-white px-2 text-[13px] font-bold" value={m.role} disabled={busy} aria-label={t('team.role')}
                    onChange={(e) => act('set_member_role', { p_user: m.user_id, p_role: e.target.value }, t('team.role_changed'))}>
                    <option value="gerant">{t('role.gerant')}</option><option value="caissier">{t('role.caissier')}</option>
                  </select>
                ) : <Badge tone={ROLE_TONE[m.role as Role]}>{t(`role.${m.role}`)}</Badge>}
                {manageable(m) && <span className="flex gap-1">
                  {m.role !== 'caissier' && (m.has_pin || m.pin_locked) && <button type="button" title={t('team.reset_pin')} aria-label={t('team.reset_pin')} disabled={busy} className="rounded-btn p-2 text-body hover:bg-panel" onClick={() => act('reset_member_pin', { p_user: m.user_id }, t('team.pin_reset_done'))}><RotateCcw className="h-4 w-4" /></button>}
                  <button type="button" title={m.is_active ? t('team.pause') : t('team.resume')} aria-label={m.is_active ? t('team.pause') : t('team.resume')} disabled={busy}
                    className={cx('rounded-btn p-2', m.is_active ? 'text-body hover:bg-bad-tint hover:text-bad' : 'bg-ok-tint text-ok')} onClick={() => act('set_member_active', { p_user: m.user_id, p_active: !m.is_active }, m.is_active ? t('team.paused_done') : t('team.resumed_done'))}><UserRoundX className="h-4 w-4" /></button>
                </span>}
              </div>
            ))}
          </div>
        )}
      </Card>
      {invitations.length > 0 && (
        <Card className="overflow-hidden">
          <div className="border-b border-line p-3"><div className="text-[14px] font-extrabold text-ink">{t('team.pending')}</div><div className="text-[12.5px] text-body">{t('team.pending_hint')}</div></div>
          <div className="divide-y divide-line">
            {invitations.map((i) => (
              <div key={i.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                <div className="min-w-0 flex-1"><div className="text-[14px] font-bold">{i.full_name ?? i.email}</div><div className="text-[12.5px] text-body"><span dir="ltr">{i.email}</span> · {t('team.expires', { date: date(i.expires_at) })}</div></div>
                <Badge tone={ROLE_TONE[i.role as Role]}>{t(`role.${i.role}`)}</Badge>
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => act('revoke_invitation', { p_invitation: i.id }, t('team.revoked'))}>{t('team.revoke')}</Button>
              </div>
            ))}
          </div>
        </Card>
      )}
      {invite && <InviteForm canInviteGerant={all} onClose={() => setInvite(false)} onDone={() => { setInvite(false); team.reload() }} />}
      {pin && <PinForm onClose={() => setPin(false)} />}
    </div>
  )
}

function InviteForm({ canInviteGerant, onClose, onDone }: { canInviteGerant: boolean; onClose: () => void; onDone: () => void }) {
  const { t } = useI18n()
  const s = useSession()
  const { busy, run } = useAction()
  const [role, setRole] = useState<'caissier' | 'gerant'>('caissier')
  const [email, setEmail] = useState('')
  const [name, setName] = useState('')
  return (
    <Modal title={t('team.invite')} sub={t('team.invite_sub')} onClose={onClose}
      footer={<>
        <Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
        <Button busy={busy} disabled={!/^\S+@\S+\.\S+$/.test(email.trim())} onClick={() => run(async () => {
          await rpc('invite_member', { p_org: s.org, p_email: email.trim(), p_role: role, p_store_id: null, p_full_name: name || null })
          onDone()
        }, t('team.invited'))}>{t('team.invite_confirm')}</Button>
      </>}>
      <div className="space-y-4">
        {canInviteGerant
          ? <Seg value={role} onChange={setRole} options={[{ value: 'caissier', label: t('role.caissier') }, { value: 'gerant', label: t('role.gerant') }]} />
          : <Note tone="brand">{t('team.gerant_invites_cashiers')}</Note>}
        <p className="text-[13.5px] text-body">{t(`team.role_desc_${role}`)}</p>
        <Field label={t('onboard.your_name')}><input className="input" value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label={t('auth.email')}><input className="input" dir="ltr" type="email" autoFocus value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
      </div>
    </Modal>
  )
}

function PinForm({ onClose }: { onClose: () => void }) {
  const { t } = useI18n()
  const s = useSession()
  const { busy, run } = useAction()
  const [pin, setPin] = useState('')
  const key = (k: string) => setPin((p) => (k === '⌫' ? p.slice(0, -1) : p.length < 6 ? p + k : p))
  return (
    <Modal title={t('team.pin_title')} sub={t('team.pin_sub')} onClose={onClose}
      footer={<>
        <Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
        <Button busy={busy} disabled={pin.length < 4} onClick={() => run(async () => { await rpc('set_my_pin', { p_org: s.org, p_pin: pin }); await s.reload(); onClose() }, t('team.pin_saved'))}>{t('common.save')}</Button>
      </>}>
      <div className="mx-auto max-w-[260px] space-y-4">
        <div className="flex justify-center gap-2" dir="ltr">{Array.from({ length: 6 }).map((_, i) => <i key={i} className={cx('h-3.5 w-3.5 rounded-full border-2', i < pin.length ? 'border-brand bg-brand' : i < 4 ? 'border-ink/40' : 'border-line')} />)}</div>
        <NumPad onKey={key} />
      </div>
    </Modal>
  )
}

// ───────── What each role may do ─────────
function Rights() {
  const { t } = useI18n()
  const s = useSession()
  const { busy, run } = useAction()
  const matrix = useLoad(() => rpc('role_matrix', { p_org: s.org }), [s.org])
  const canEdit = s.can('org.manage')
  const rows: any[] = matrix.data ?? []
  const groups = [...new Set(rows.map((r) => r.group as string))]
  const changed = (role: 'gerant' | 'caissier') => rows.some((r) => r[role] !== r[`default_${role}`])
  const set = (role: string, key: string, allowed: boolean) => run(async () => { await rpc('set_role_permission', { p_org: s.org, p_role: role, p_permission: key, p_allowed: allowed }); matrix.reload() })
  const reset = (role: string) => run(async () => { await rpc('reset_role_permissions', { p_org: s.org, p_role: role }); matrix.reload() }, t('team.rights_reset_done'))
  if (matrix.error) return <Card><Refused error={matrix.error} /></Card>
  if (!matrix.data) return <Card><Spinner /></Card>
  return (
    <div className="space-y-4">
      <Note tone="brand">{canEdit ? t('team.rights_owner_note') : t('team.rights_read_note')}</Note>
      <Card className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px]">
            <thead><tr>
              <th className="th">{t('team.right')}</th>
              {(['owner', 'gerant', 'caissier'] as Role[]).map((r) => (
                <th key={r} className="th w-[130px] text-center">
                  <div>{t(`role.${r}`)}</div>
                  {canEdit && r !== 'owner' && changed(r) && <button type="button" className="mt-0.5 text-[11px] font-bold normal-case tracking-normal text-brand underline" disabled={busy} onClick={() => reset(r)}>{t('team.rights_reset')}</button>}
                </th>
              ))}
            </tr></thead>
            <tbody>
              {groups.map((g) => [
                <tr key={g}><td colSpan={4} className="bg-panel/70 px-4 py-1.5 text-[11px] font-bold uppercase tracking-wider text-mute">{t(`permgroup.${g}`)}</td></tr>,
                ...rows.filter((r) => r.group === g).map((r) => (
                  <tr key={r.key} className="row">
                    <td className="td">{t(`perm.${r.key}`)}{r.locked && <Lock className="ms-1.5 inline h-3.5 w-3.5 text-mute" aria-label={t('team.locked')} />}</td>
                    <td className="td text-center"><span className="inline-flex"><Toggle on={r.owner} disabled label={t('role.owner')} /></span></td>
                    {(['gerant', 'caissier'] as const).map((role) => (
                      <td key={role} className="td text-center"><span className="inline-flex"><Toggle on={r[role]} disabled={!canEdit || r.locked || busy} label={`${t(`role.${role}`)} · ${t(`perm.${r.key}`)}`} onChange={(v) => set(role, r.key, v)} /></span></td>
                    ))}
                  </tr>
                )),
              ])}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  )
}

// ───────── Journal of sensitive actions ─────────
function Journal() {
  const { t, tt, date } = useI18n()
  const s = useSession()
  const list = useLoad(() => rpc('list_audit', { p_org: s.org, p_limit: 120 }), [s.org])
  const rows: any[] = list.data ?? []
  const detail = (d: any): string => {
    if (!d || typeof d !== 'object') return ''
    const parts: string[] = []
    if (d.ticket_code) parts.push(String(d.ticket_code))
    if (d.reason) parts.push(String(d.reason))
    if (d.note) parts.push(String(d.note))
    if (d.permission) parts.push(tt(`perm.${d.permission}`, String(d.permission)))
    if (Array.isArray(d.permissions)) parts.push(d.permissions.map((p: string) => tt(`perm.${p}`, p)).join(', '))
    if (d.role) parts.push(tt(`role.${d.role}`, String(d.role)))
    if (d.number) parts.push(`n° ${d.number}`)
    if (typeof d.amount === 'number') parts.push(String(d.amount))
    if (typeof d.difference === 'number') parts.push(String(d.difference))
    return parts.join(' · ')
  }
  return (
    <Card className="overflow-hidden">
      {list.error ? <Refused error={list.error} /> : list.loading && !list.data ? <Spinner /> : rows.length === 0 ? <Empty icon={<ScrollText className="h-5 w-5" />} title={t('team.journal_none')} /> : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[620px]">
            <thead><tr><th className="th">{t('common.date')}</th><th className="th">{t('team.who')}</th><th className="th">{t('team.action')}</th><th className="th">{t('team.details')}</th></tr></thead>
            <tbody>
              {rows.map((a) => (
                <tr key={a.id} className="row">
                  <td className="td num whitespace-nowrap text-body">{date(a.created_at, true)}</td>
                  <td className="td font-semibold">{a.user_name ?? '—'}</td>
                  <td className="td"><Badge tone={/wrong_pin|voided|difference|paused|bounced/.test(a.action) ? 'bad' : /exception|adjusted|returned|approval|permission/.test(a.action) ? 'warn' : 'neutral'}>{tt(`audit.${a.action}`, a.action)}</Badge></td>
                  <td className="td text-[13px] text-body">{detail(a.data)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  )
}

// ───────── The shop's own rules (owner) ─────────
function ShopSettings() {
  const { t } = useI18n()
  const s = useSession()
  const { busy, run } = useAction()
  const [f, setF] = useState({
    name: s.m.org_name, city: s.m.city ?? '', phone: s.m.settings.phone ?? '', ice: s.m.settings.ice ?? '',
    max: String(s.m.settings.cashier_max_discount_pct), negative: s.m.settings.allow_negative_stock,
  })
  const set = (k: 'name' | 'city' | 'phone' | 'ice' | 'max') => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value })
  const max = Number(f.max.replace(',', '.'))
  return (
    <Card className="max-w-2xl p-5">
      <div className="mb-4 flex items-center gap-2 text-[15px] font-extrabold text-ink"><Settings2 className="h-4 w-4 text-brand" />{t('team.shop_title')}</div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t('onboard.shop_name')}><input className="input" value={f.name} onChange={set('name')} /></Field>
        <Field label={t('common.city')}><input className="input" value={f.city} onChange={set('city')} /></Field>
        <Field label={t('common.phone')}><input className="input" dir="ltr" value={f.phone} onChange={set('phone')} /></Field>
        <Field label="ICE" hint={t('team.ice_hint')}><input className="input num" dir="ltr" value={f.ice} onChange={set('ice')} /></Field>
        <Field label={t('team.max_discount')} hint={t('team.max_discount_hint')}><input className="input num" dir="ltr" inputMode="decimal" value={f.max} onChange={set('max')} /></Field>
        <div className="flex items-start gap-3 rounded-btn border border-line p-3">
          <Toggle on={f.negative} onChange={(v) => setF({ ...f, negative: v })} label={t('team.negative_stock')} />
          <div><div className="text-[13.5px] font-bold text-ink">{t('team.negative_stock')}</div><div className="text-[12px] text-body">{t('team.negative_stock_hint')}</div></div>
        </div>
      </div>
      <div className="mt-4 flex items-center gap-3">
        <Button busy={busy} icon={<ShieldCheck className="h-4 w-4" />} disabled={f.name.trim().length < 2 || Number.isNaN(max) || max < 0 || max > 100} onClick={() => run(async () => {
          await rpc('update_org_settings', { p_org: s.org, p_settings: { name: f.name, city: f.city, phone: f.phone, ice: f.ice, cashier_max_discount_pct: max, allow_negative_stock: f.negative } })
          await s.reload()
        }, t('common.saved'))}>{t('common.save')}</Button>
      </div>
    </Card>
  )
}
