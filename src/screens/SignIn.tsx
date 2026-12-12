// The way in. In the demo: choose who to enter as (owner, gérant or caissier).
// With Supabase: e-mail and password, then create a shop or accept an invitation.
import { useState } from 'react'
import { Check, Crown, ShoppingCart, Store, UserCog } from 'lucide-react'
import { rpc } from '../lib/api'
import type { Cloud } from '../lib/cloud'
import type { BootStep } from '../lib/demo'
import type { DemoUser } from '../lib/demoSeed'
import { useI18n } from '../lib/i18n'
import type { Ctx, Role } from '../lib/types'
import { LangSwitch, Wordmark } from '../ui/Shell'
import { Badge, Button, Card, Field, Kicker, Note, cx, useAction } from '../ui/kit'

export function BootScreen({ step, error }: { step: BootStep; error?: string }) {
  const { t } = useI18n()
  const steps: BootStep[] = ['engine', 'schema', 'data']
  const at = steps.indexOf(step)
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-6 px-6">
      <Wordmark />
      {error ? (
        <div className="max-w-md"><Note tone="bad">{t('boot.failed')}<div className="mt-1 break-words text-[12px] opacity-80" dir="ltr">{error}</div></Note></div>
      ) : (
        <Card className="w-full max-w-sm p-5">
          <div className="mb-3 text-[14px] font-bold text-ink">{t('boot.title')}</div>
          <ol className="space-y-2.5">
            {steps.map((s, i) => (
              <li key={s} className="flex items-center gap-3 text-[14px]">
                <span className={cx('flex h-6 w-6 items-center justify-center rounded-[7px] border-2 text-[11px] font-extrabold',
                  i < at ? 'border-brand bg-brand text-white' : i === at ? 'animate-pulse border-brand text-brand' : 'border-line text-mute')}>
                  {i < at ? <Check className="h-3.5 w-3.5" /> : i + 1}
                </span>
                <span className={i <= at ? 'font-semibold text-ink' : 'text-mute'}>{t(`boot.${s}`)}</span>
              </li>
            ))}
          </ol>
        </Card>
      )}
    </div>
  )
}

const ROLE_ICON: Record<Role, typeof Crown> = { owner: Crown, gerant: UserCog, caissier: ShoppingCart }

export function DemoSignIn({ users, onPick }: { users: DemoUser[]; onPick: (u: DemoUser) => Promise<void> }) {
  const { t } = useI18n()
  const { busy, run } = useAction()
  const [picked, setPicked] = useState<string | null>(null)
  const cards = (['owner', 'gerant', 'caissier'] as Role[]).map((r) => users.find((u) => u.role === r)!).filter(Boolean)
  return (
    <div className="mx-auto flex min-h-screen max-w-6xl flex-col px-5 py-6">
      <header className="flex items-center justify-between">
        <Wordmark />
        <LangSwitch />
      </header>
      <section className="mx-auto mt-10 max-w-3xl text-center sm:mt-16">
        <Kicker>{t('signin.kicker')}</Kicker>
        <h1 className="mt-4 text-[34px] font-extrabold leading-[1.08] tracking-tight text-ink sm:text-[52px]">
          {t('signin.title_a')} <span className="text-brand">{t('signin.title_b')}</span>
        </h1>
        <p className="mx-auto mt-4 max-w-xl text-[16px] text-body">{t('signin.sub')}</p>
      </section>
      <section className="mt-10 grid gap-4 md:grid-cols-3">
        {cards.map((u, i) => {
          const Icon = ROLE_ICON[u.role]
          return (
            <Card key={u.id} className={cx('flex flex-col p-5 transition hover:-translate-y-0.5 hover:border-brand', u.role === 'owner' && 'border-brand')}>
              <div className="flex items-center justify-between">
                <span className="num flex h-9 w-9 items-center justify-center rounded-[9px] border-2 border-brand text-[13px] font-extrabold text-brand">0{i + 1}</span>
                <Icon className="h-5 w-5 text-brand" />
              </div>
              <div className="mt-4 text-[20px] font-extrabold tracking-tight text-ink">{t(`role.${u.role}`)}</div>
              <div className="text-[13.5px] text-body">{u.name}</div>
              <ul className="mt-4 flex-1 space-y-2">
                {[1, 2, 3].map((n) => (
                  <li key={n} className="flex items-start gap-2 text-[14px] text-ink">
                    <Check className="mt-0.5 h-4 w-4 shrink-0 text-brand" />{t(`signin.${u.role}.${n}`)}
                  </li>
                ))}
              </ul>
              <Button className="mt-5 w-full" arrow variant={u.role === 'owner' ? 'primary' : 'secondary'} busy={busy && picked === u.id} disabled={busy}
                onClick={() => { setPicked(u.id); run(() => onPick(u)) }}>
                {t('signin.enter_as', { role: t(`role.${u.role}`) })}
              </Button>
            </Card>
          )
        })}
      </section>
      <footer className="mt-8 flex flex-wrap items-center justify-center gap-2 pb-4 text-center text-[12.5px] text-mute">
        <Badge tone="brand">{t('signin.demo_badge')}</Badge>{t('signin.demo_note')}
      </footer>
    </div>
  )
}

export function CloudSignIn({ cloud }: { cloud: Cloud }) {
  const { t } = useI18n()
  const [mode, setMode] = useState<'in' | 'up'>('in')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [problem, setProblem] = useState<string | null>(null)
  const [info, setInfo] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true); setProblem(null); setInfo(null)
    const res = mode === 'in'
      ? await cloud.client.auth.signInWithPassword({ email, password })
      : await cloud.client.auth.signUp({ email, password })
    setBusy(false)
    if (res.error) setProblem(mode === 'in' ? t('auth.bad_login') : res.error.message)
    else if (mode === 'up' && !res.data.session) setInfo(t('auth.check_mail'))
  }
  return (
    <div className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-5 py-8">
      <div className="mb-6 flex items-center justify-between"><Wordmark /><LangSwitch /></div>
      <Card className="p-6">
        <h1 className="text-[24px] font-extrabold tracking-tight text-ink">{t(mode === 'in' ? 'auth.sign_in' : 'auth.sign_up')}</h1>
        <form onSubmit={submit} className="mt-4 space-y-3">
          <Field label={t('auth.email')}><input className="input" type="email" required autoComplete="email" dir="ltr" value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
          <Field label={t('auth.password')}><input className="input" type="password" required minLength={8} autoComplete={mode === 'in' ? 'current-password' : 'new-password'} dir="ltr" value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
          {problem && <Note tone="bad">{problem}</Note>}
          {info && <Note tone="ok">{info}</Note>}
          <Button type="submit" className="w-full" arrow busy={busy}>{t(mode === 'in' ? 'auth.sign_in' : 'auth.sign_up')}</Button>
        </form>
        <button type="button" className="mt-4 text-[13.5px] font-bold text-brand hover:underline" onClick={() => { setMode(mode === 'in' ? 'up' : 'in'); setProblem(null) }}>
          {t(mode === 'in' ? 'auth.to_sign_up' : 'auth.to_sign_in')}
        </button>
      </Card>
    </div>
  )
}

/** Signed in, but not yet in any shop: open one, or join the one that invited you. */
export function Onboarding({ ctx, onDone, onSignOut }: { ctx: Ctx; onDone: () => Promise<void>; onSignOut: () => void }) {
  const { t } = useI18n()
  const { busy, run } = useAction()
  const [name, setName] = useState('')
  const [city, setCity] = useState('')
  const [owner, setOwner] = useState(ctx.profile?.full_name ?? '')
  return (
    <div className="mx-auto flex min-h-screen max-w-md flex-col justify-center gap-4 px-5 py-8">
      <div className="flex items-center justify-between"><Wordmark /><LangSwitch /></div>
      {ctx.invitations.map((inv) => (
        <Card key={inv.token} className="flex items-center gap-3 p-4">
          <Store className="h-5 w-5 shrink-0 text-brand" />
          <div className="min-w-0 flex-1">
            <div className="truncate text-[15px] font-bold text-ink">{inv.org_name}</div>
            <div className="text-[13px] text-body">{t('onboard.invited_as', { role: t(`role.${inv.role}`) })}</div>
          </div>
          <Button size="sm" busy={busy} onClick={() => run(async () => { await rpc('accept_invitation', { p_token: inv.token }); await onDone() })}>{t('onboard.join')}</Button>
        </Card>
      ))}
      <Card className="p-6">
        <h1 className="text-[22px] font-extrabold tracking-tight text-ink">{t('onboard.title')}</h1>
        <p className="mt-1 text-[14px] text-body">{t('onboard.sub')}</p>
        <form className="mt-4 space-y-3" onSubmit={(e) => { e.preventDefault(); run(async () => { await rpc('create_organization', { p_name: name, p_city: city || null, p_owner_name: owner || null }); await onDone() }) }}>
          <Field label={t('onboard.shop_name')}><input className="input" required minLength={2} value={name} onChange={(e) => setName(e.target.value)} /></Field>
          <Field label={t('common.city')}><input className="input" value={city} onChange={(e) => setCity(e.target.value)} /></Field>
          <Field label={t('onboard.your_name')}><input className="input" required minLength={2} value={owner} onChange={(e) => setOwner(e.target.value)} /></Field>
          <Button type="submit" className="w-full" arrow busy={busy}>{t('onboard.create')}</Button>
        </form>
      </Card>
      <button type="button" className="text-[13px] font-bold text-body hover:text-ink" onClick={onSignOut}>{t('nav.sign_out')}</button>
    </div>
  )
}
