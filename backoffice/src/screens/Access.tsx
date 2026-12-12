// Who may open the back office: the owner, sales and support accounts, and one's own passphrase.
import { useState } from 'react'
import { Plus, ShieldCheck } from 'lucide-react'
import { useI18n } from '../../../src/lib/i18n'
import { Badge, Button, Card, Empty, Field, Modal, Note, PageHead, Refused, Spinner, Toggle, useAction, useLoad } from '../../../src/ui/kit'
import { MIN_PASSPHRASE, newSecret, passHash } from '../lib/pass'
import { call } from '../lib/store'
import { PassInput, SectionTitle, useBo, type Row } from '../ui/bits'

const ROLES = ['owner', 'sales', 'support'] as const

function AccountForm({ account, onClose, onSaved }: { account?: Row; onClose: () => void; onSaved: () => void }) {
  const { t } = useI18n()
  const s = useBo()
  const act = useAction()
  const [name, setName] = useState(account?.name ?? '')
  const [email, setEmail] = useState(account?.email ?? '')
  const [role, setRole] = useState<string>(account?.role ?? 'sales')
  const [active, setActive] = useState<boolean>(account?.is_active ?? true)
  const [pass, setPass] = useState('')
  const owner = account?.role === 'owner'
  const needPass = !account
  const passOk = pass.length === 0 ? !needPass : pass.length >= MIN_PASSPHRASE
  const save = () => act.run(async () => {
    const secret = pass ? await newSecret(pass) : {}
    await s.api('bo_account_save', { p_account: { id: account?.id ?? null, name, email, role, is_active: active, ...secret } })
    onSaved()
  }, t('bo.common.saved'))
  return (
    <Modal title={account ? t('bo.access.edit') : t('bo.access.add')} onClose={onClose} footer={
      <>
        <Button variant="ghost" onClick={onClose}>{t('bo.common.cancel')}</Button>
        <Button busy={act.busy} disabled={name.trim().length < 2 || !/.@./.test(email) || !passOk} onClick={save}>{t('bo.common.save')}</Button>
      </>
    }>
      <div className="space-y-3">
        <Field label={t('bo.first.name')}><input className="input" value={name} onChange={(e) => setName(e.target.value)} autoFocus /></Field>
        <Field label={t('bo.first.email')}><input className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
        {!owner && (
          <Field label={t('bo.access.role')}>
            <select className="input" value={role} onChange={(e) => setRole(e.target.value)}>
              {(['sales', 'support'] as const).map((r) => <option key={r} value={r}>{t(`bo.role.${r}`)}</option>)}
            </select>
          </Field>
        )}
        {!owner && <div className="text-[12.5px] text-body">{t(`bo.role_desc.${role}`)}</div>}
        {!owner && account && (
          <div className="flex items-center justify-between rounded-btn border border-line px-3 py-2">
            <span className="text-[13.5px] font-semibold text-ink">{t('bo.access.active')}</span>
            <Toggle on={active} onChange={setActive} label={t('bo.access.active')} />
          </div>
        )}
        <Field label={account ? t('bo.access.new_pass') : t('bo.first.pass')} hint={t('bo.first.pass_hint', { n: MIN_PASSPHRASE })}>
          <PassInput value={pass} onChange={setPass} />
        </Field>
      </div>
    </Modal>
  )
}

/** Changing one's own passphrase: the old one first. */
export function MyPassphrase({ onClose }: { onClose: () => void }) {
  const { t } = useI18n()
  const s = useBo()
  const act = useAction()
  const [old, setOld] = useState('')
  const [p1, setP1] = useState('')
  const [p2, setP2] = useState('')
  const save = () => act.run(async () => {
    const st = await call<{ salt: string; iterations: number }>('bo_sign_in_start', { p_email: s.me.email })
    const oldHash = await passHash(old, st.salt, st.iterations)
    const secret = await newSecret(p1)
    await s.api('bo_change_passphrase', { p_old_hash: oldHash, p_salt: secret.salt, p_iterations: secret.iterations, p_hash: secret.hash })
    onClose()
  }, t('bo.access.pass_changed'))
  return (
    <Modal title={t('bo.nav.my_pass')} sub={s.me.email} onClose={onClose} footer={
      <>
        <Button variant="ghost" onClick={onClose}>{t('bo.common.cancel')}</Button>
        <Button busy={act.busy} disabled={!old || p1.length < MIN_PASSPHRASE || p1 !== p2} onClick={save}>{t('bo.common.save')}</Button>
      </>
    }>
      <div className="space-y-3">
        <Field label={t('bo.access.old_pass')}><PassInput value={old} onChange={setOld} autoFocus /></Field>
        <Field label={t('bo.access.new_pass')} hint={t('bo.first.pass_hint', { n: MIN_PASSPHRASE })}><PassInput value={p1} onChange={setP1} /></Field>
        <Field label={t('bo.first.pass_again')} hint={p2 && p1 !== p2 ? t('bo.first.pass_differ') : undefined}><PassInput value={p2} onChange={setP2} /></Field>
      </div>
    </Modal>
  )
}

export function Access() {
  const { t, date } = useI18n()
  const s = useBo()
  const act = useAction()
  const q = useLoad(() => s.api<Row>('bo_accounts'), [])
  const [editing, setEditing] = useState<Row | null | 'new'>(null)
  const d = q.data
  return (
    <div>
      <PageHead kicker={t('bo.nav.access')} title={t('bo.access.title')} sub={t('bo.access.sub')}
        actions={<Button icon={<Plus className="h-4 w-4" />} onClick={() => setEditing('new')}>{t('bo.access.add')}</Button>} />
      <div className="mb-4"><Note tone="warn">{t('bo.access.this_computer')}</Note></div>
      <div className="mb-4 grid gap-3 lg:grid-cols-3">
        {ROLES.map((r) => (
          <Card key={r} className="p-4">
            <div className="mb-1 text-[14px] font-extrabold text-ink">{t(`bo.role.${r}`)}</div>
            <div className="text-[13px] text-body">{t(`bo.role_desc.${r}`)}</div>
          </Card>
        ))}
      </div>
      {q.error ? <Refused error={q.error} /> : !d ? <Spinner /> : d.accounts.length === 0 ? <Empty icon={<ShieldCheck className="h-6 w-6" />} title={t('bo.access.title')} /> : (
        <Card className="p-4">
          <SectionTitle>{t('bo.access.accounts')}</SectionTitle>
          <ul className="divide-y divide-line">
            {d.accounts.map((a: Row) => (
              <li key={a.id} className="flex flex-wrap items-center gap-3 py-2.5">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-bold text-ink">{a.name}</span>
                    <Badge tone={a.role === 'owner' ? 'brand' : 'neutral'}>{t(`bo.role.${a.role}`)}</Badge>
                    {!a.is_active && <Badge tone="bad">{t('bo.access.off')}</Badge>}
                    {a.locked && <Badge tone="warn">{t('bo.access.locked')}</Badge>}
                  </div>
                  <div className="text-[12.5px] text-mute">{a.email} · {a.last_sign_in ? t('bo.access.last_in', { date: date(a.last_sign_in, true) }) : t('bo.access.never_in')}</div>
                </div>
                {a.locked && <Button size="sm" variant="secondary" busy={act.busy} onClick={() => act.run(async () => { await s.api('bo_account_unlock', { p_id: a.id }); q.reload() }, t('bo.access.unlocked'))}>{t('bo.access.unlock')}</Button>}
                <Button size="sm" variant="soft" onClick={() => setEditing(a)}>{t('bo.common.edit')}</Button>
              </li>
            ))}
          </ul>
        </Card>
      )}
      {editing && <AccountForm account={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); q.reload() }} />}
    </div>
  )
}
