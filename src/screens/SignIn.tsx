// The way in. In the demo: choose who to enter as (owner, gérant or caissier).
// On the shop's own computer: the first start (create the shop, restore, try the demo), then a PIN each.
// With Supabase: e-mail and password, then create a shop or accept an invitation.
import { useCallback, useEffect, useState } from 'react'
import { ArchiveRestore, CalendarClock, Check, GraduationCap, Crown, Download, FileUp, KeyRound, Lock, MonitorSmartphone, Phone, PlayCircle, ShoppingCart, Store, Upload, UserCog } from 'lucide-react'
import { rpc } from '../lib/api'
import type { Cloud } from '../lib/cloud'
import type { BootStep } from '../lib/demo'
import type { DemoUser } from '../lib/demoSeed'
import { useI18n } from '../lib/i18n'
import { readFileText } from '../lib/local/files'
import type { Invite } from '../lib/local/setup'
import type { CodeProblem, LocalShop, NewShop, Person, SignInResult } from '../lib/local/shop'
import { SendCode } from './settings/Licence'
import type { Ctx, Role } from '../lib/types'
import { LangSwitch, Wordmark } from '../ui/Shell'
import { Badge, Button, Card, Field, Kicker, Note, NumPad, cx, errorText, useAction } from '../ui/kit'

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

export function DemoSignIn({ users, onPick, onBack, practice }: { users: DemoUser[]; onPick: (u: DemoUser) => Promise<void>; onBack?: () => void; practice?: boolean }) {
  const { t } = useI18n()
  const { busy, run } = useAction()
  const [picked, setPicked] = useState<string | null>(null)
  const cards = (['owner', 'gerant', 'caissier'] as Role[]).map((r) => users.find((u) => u.role === r)!).filter(Boolean)
  return (
    <div className="mx-auto flex min-h-screen max-w-6xl flex-col px-5 py-6">
      <header className="flex items-center justify-between gap-3">
        <Wordmark />
        <div className="flex items-center gap-2">
          {onBack && <Button size="sm" variant="secondary" onClick={onBack}>{t(practice ? 'local.practice_leave' : 'local.demo_back')}</Button>}
          <LangSwitch />
        </div>
      </header>
      {practice && <div role="status" className="mt-4 rounded-btn border border-warn/30 bg-warn-tint px-4 py-2 text-center text-[13.5px] font-semibold text-warn">{t('local.practice_bar')}</div>}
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

// ───────────────────────── The program on the shop's own computer ─────────────────────────

/** The program is already open in another tab or window of this browser: one at a time keeps the data whole. */
export function TabTaken() {
  const { t } = useI18n()
  return (
    <div className="mx-auto flex min-h-screen max-w-md flex-col items-center justify-center gap-5 px-6 text-center">
      <Wordmark />
      <Card className="p-6">
        <MonitorSmartphone className="mx-auto h-8 w-8 text-brand" />
        <h1 className="mt-3 text-[20px] font-extrabold tracking-tight text-ink">{t('local.taken_title')}</h1>
        <p className="mt-2 text-[14px] text-body">{t('local.taken_sub')}</p>
        <Button className="mt-5 w-full" variant="secondary" onClick={() => window.location.reload()}>{t('local.taken_retry')}</Button>
      </Card>
      <LangSwitch />
    </div>
  )
}

/** The database on this computer could not be opened by this version: the data is untouched, and can be taken away as a backup file. */
export function EngineTrouble({ newer, onRescue }: { newer: boolean; onRescue: () => Promise<void> }) {
  const { t } = useI18n()
  const { busy, run } = useAction()
  return (
    <div className="mx-auto flex min-h-screen max-w-md flex-col items-center justify-center gap-5 px-6">
      <Wordmark />
      <Note tone="bad">{t(newer ? 'local.engine_newer' : 'local.engine_failed')}</Note>
      <Button className="w-full" icon={<Download className="h-4 w-4" />} busy={busy} onClick={() => run(onRescue, t('local.rescue_done'))}>{t('local.rescue')}</Button>
      <LangSwitch />
    </div>
  )
}

/**
 * The computer's clock is more than a day behind the last date HRI saw (an old computer whose battery is dead
 * starts in a year long past). Nothing can be written until the date is right: this screen says so plainly,
 * shows both dates, and the program goes on where it was as soon as "Réessayer" finds the clock right.
 */
export function ClockScreen({ shop }: { shop: LocalShop }) {
  const { t, date, time } = useI18n()
  const { busy, run } = useAction()
  const [still, setStill] = useState(false)
  const [, redraw] = useState(0)
  // The computer's time shown here follows the clock while the screen stays up.
  useEffect(() => { const id = setInterval(() => redraw((n) => n + 1), 30_000); return () => clearInterval(id) }, [])
  const now = new Date(shop.now()).toISOString()
  const seen = new Date(shop.clockSeen).toISOString()
  return (
    <div className="mx-auto flex min-h-screen max-w-md flex-col items-center justify-center gap-5 px-6">
      <div className="flex w-full items-center justify-between"><Wordmark /><LangSwitch /></div>
      <Card className="w-full p-6">
        <CalendarClock className="h-8 w-8 text-bad" />
        <h1 className="mt-3 text-[22px] font-extrabold tracking-tight text-ink">{t('local.clock_title')}</h1>
        <dl className="mt-4 space-y-2 text-[14.5px]">
          <div className="flex items-baseline justify-between gap-3 rounded-btn border border-bad/30 bg-bad-tint px-3 py-2">
            <dt className="text-body">{t('local.clock_computer')}</dt><dd className="num font-extrabold text-bad" dir="ltr">{date(now)} · {time(now)}</dd>
          </div>
          <div className="flex items-baseline justify-between gap-3 rounded-btn border border-line bg-panel px-3 py-2">
            <dt className="text-body">{t('local.clock_seen')}</dt><dd className="num font-extrabold text-ink" dir="ltr">{date(seen)} · {time(seen)}</dd>
          </div>
        </dl>
        <p className="mt-4 text-[16px] font-bold text-ink">{t('local.clock_fix')}</p>
        <p className="mt-1 text-[13.5px] text-body">{t('local.clock_safe')}</p>
        {still && <div className="mt-3"><Note tone="bad">{t('local.clock_still')}</Note></div>}
        <Button className="mt-5 w-full" arrow busy={busy} onClick={() => run(async () => { setStill(!(await shop.checkClock())) })}>{t('local.clock_retry')}</Button>
      </Card>
    </div>
  )
}

type WelcomeChoice = 'create' | 'restore' | 'demo'

/** First start on this computer: create the shop, bring back a backup, or look at the demonstration first. */
export function Welcome({ trialDays, onCreate, onRestore, onDemo, invite, inviteBroken, onJoin, onLink }: {
  trialDays: number
  /** In the desktop program, the seller's link is pasted (a click on it opens the browser). False when it is not one. */
  onLink?: (text: string) => boolean
  /** Offered when the settings name the seller's server: this computer becomes an annex till or a phone of a shop. */
  onJoin?: () => void
  onCreate: (shop: NewShop) => Promise<void>
  onRestore: (file: File) => void
  onDemo: () => Promise<void>
  /** The seller's invitation (#invite=…): "Créer mon magasin" opens pre-filled. */
  invite?: Invite | null
  /** An invitation link was opened but could not be read. */
  inviteBroken?: boolean
}) {
  const { t } = useI18n()
  const { busy, run } = useAction()
  const [step, setStep] = useState<'choose' | 'create'>(invite ? 'create' : 'choose')
  const [link, setLink] = useState('')
  const [linkBad, setLinkBad] = useState(false)
  const choices: Array<{ id: WelcomeChoice; icon: typeof Store; title: string; sub: string }> = [
    { id: 'create', icon: Store, title: t('local.welcome_create'), sub: t('local.welcome_create_sub', { n: trialDays }) },
    { id: 'restore', icon: ArchiveRestore, title: t('local.welcome_restore'), sub: t('local.welcome_restore_sub') },
    { id: 'demo', icon: PlayCircle, title: t('local.welcome_demo'), sub: t('local.welcome_demo_sub') },
  ]
  if (step === 'create') return <CreateShop trialDays={trialDays} invite={invite ?? null} onBack={() => setStep('choose')} onCreate={onCreate} />
  return (
    <div className="mx-auto flex min-h-screen max-w-5xl flex-col px-5 py-6">
      <header className="flex items-center justify-between"><Wordmark /><LangSwitch /></header>
      <section className="mx-auto mt-10 max-w-2xl text-center sm:mt-14">
        <Kicker>{t('local.welcome_kicker')}</Kicker>
        <h1 className="mt-4 text-[30px] font-extrabold leading-[1.1] tracking-tight text-ink sm:text-[44px]">{t('local.welcome_title')}</h1>
        <p className="mx-auto mt-3 max-w-xl text-[15px] text-body">{t('local.welcome_sub')}</p>
        <p className="mt-3 text-[13px] text-mute" dir="ltr">{t('local.welcome_three')}</p>
        {inviteBroken && <div className="mx-auto mt-4 max-w-lg text-start"><Note tone="warn">{t('local.invite_broken')}</Note></div>}
      </section>
      <section className={cx('mt-10 grid gap-4 md:grid-cols-3', onJoin && 'lg:grid-cols-4')}>
        {choices.map((c) => (
          <Card key={c.id} className={cx('flex flex-col p-5', c.id === 'create' && 'border-brand')}>
            <c.icon className="h-6 w-6 text-brand" />
            <div className="mt-3 text-[18px] font-extrabold tracking-tight text-ink">{c.title}</div>
            <p className="mt-1 flex-1 text-[13.5px] text-body">{c.sub}</p>
            {c.id === 'restore' ? (
              <label className="mt-4 inline-flex cursor-pointer items-center justify-center gap-2 rounded-btn border-2 border-ink px-4 py-2.5 text-[14px] font-bold text-ink hover:bg-panel">
                <Upload className="h-4 w-4" />{t('local.choose_file')}
                <input type="file" className="sr-only" aria-label={t('local.welcome_restore')} accept=".hribak,application/octet-stream,application/json"
                  onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) onRestore(f) }} />
              </label>
            ) : (
              <Button className="mt-4 w-full" arrow variant={c.id === 'create' ? 'primary' : 'secondary'} busy={busy && c.id === 'demo'} disabled={busy}
                onClick={() => (c.id === 'create' ? setStep('create') : run(onDemo))}>
                {c.title}
              </Button>
            )}
          </Card>
        ))}
        {onJoin && (
          <Card className="flex flex-col p-5" data-testid="welcome-join">
            <MonitorSmartphone className="h-6 w-6 text-brand" />
            <div className="mt-3 text-[18px] font-extrabold tracking-tight text-ink">{t('tills.join')}</div>
            <p className="mt-1 flex-1 text-[13.5px] text-body">{t('tills.join_sub')}</p>
            <Button className="mt-4 w-full" arrow variant="secondary" disabled={busy} onClick={onJoin}>{t('tills.join')}</Button>
          </Card>
        )}
      </section>
      {onLink && (
        <Card className="mx-auto mt-6 w-full max-w-2xl p-5" data-testid="welcome-link">
          <form onSubmit={(e) => { e.preventDefault(); if (onLink(link)) { setLinkBad(false); setStep('create') } else setLinkBad(true) }}>
            <Field label={t('desk.paste')} hint={t('desk.paste_sub')}>
              <input className="input" dir="ltr" value={link} onChange={(e) => { setLink(e.target.value); setLinkBad(false) }} />
            </Field>
            {linkBad && <div className="mt-2"><Note tone="warn">{t('desk.paste_bad')}</Note></div>}
            <Button type="submit" className="mt-3" variant="secondary" disabled={!link.trim() || busy}>{t('desk.paste_go')}</Button>
          </form>
        </Card>
      )}
    </div>
  )
}

const PIN_RE = /^[0-9]{4,6}$/

function CreateShop({ trialDays, invite, onBack, onCreate }: { trialDays: number; invite: Invite | null; onBack: () => void; onCreate: (shop: NewShop) => Promise<void> }) {
  const { t } = useI18n()
  const { busy, run } = useAction()
  const [f, setF] = useState({ name: invite?.shop.name ?? '', city: invite?.shop.city ?? '', phone: invite?.shop.phone ?? '', ice: invite?.shop.ice ?? '', owner: '', pin: '', pin2: '' })
  const pre = !!invite && f.name.trim().length >= 2
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setF({ ...f, [k]: k === 'pin' || k === 'pin2' ? e.target.value.replace(/\D/g, '').slice(0, 6) : e.target.value })
  const problem = f.name.trim().length < 2 ? null
    : f.owner.trim().length < 2 ? null
    : !PIN_RE.test(f.pin) ? (f.pin ? t('local.pin_rule') : null)
    : f.pin2 && f.pin2 !== f.pin ? t('local.pin_mismatch') : null
  const ready = f.name.trim().length >= 2 && f.owner.trim().length >= 2 && PIN_RE.test(f.pin) && f.pin === f.pin2
  return (
    <div className="mx-auto flex min-h-screen max-w-md flex-col justify-center gap-4 px-5 py-8">
      <div className="flex items-center justify-between"><Wordmark /><LangSwitch /></div>
      <Card className="p-6">
        <h1 className="text-[22px] font-extrabold tracking-tight text-ink">{t('local.create_title')}</h1>
        <p className="mt-1 text-[14px] text-body">{t('local.create_sub', { n: trialDays })}</p>
        <form className="mt-4 space-y-3" onSubmit={(e) => {
          e.preventDefault()
          if (ready) run(() => onCreate({
            name: f.name.trim(), city: f.city.trim(), phone: f.phone.trim(), owner: f.owner.trim(), pin: f.pin,
            ...(invite ? { ice: f.ice.trim(), lang: invite.lang, ref: invite.ref, seller: invite.seller } : {}),
          }))
        }}>
          {invite && <Note tone="brand">{t('local.invite_prefilled')}</Note>}
          <Field label={t('onboard.shop_name')}><input className="input" required minLength={2} autoFocus={!pre} value={f.name} onChange={set('name')} /></Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t('common.city')}><input className="input" value={f.city} onChange={set('city')} /></Field>
            <Field label={t('common.phone')}><input className="input" dir="ltr" inputMode="tel" value={f.phone} onChange={set('phone')} /></Field>
          </div>
          {invite && (invite.shop.ice || f.ice) && <Field label={t('local.ice')}><input className="input num" dir="ltr" inputMode="numeric" value={f.ice} onChange={set('ice')} /></Field>}
          <Field label={t('onboard.your_name')}><input className="input" required minLength={2} autoFocus={pre} value={f.owner} onChange={set('owner')} /></Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t('local.pin')} hint={t('local.pin_hint')}><input className="input num" type="password" inputMode="numeric" autoComplete="new-password" dir="ltr" value={f.pin} onChange={set('pin')} /></Field>
            <Field label={t('local.pin_again')}><input className="input num" type="password" inputMode="numeric" autoComplete="new-password" dir="ltr" value={f.pin2} onChange={set('pin2')} /></Field>
          </div>
          {problem && <Note tone="warn">{problem}</Note>}
          <Button type="submit" className="w-full" arrow busy={busy} disabled={!ready}>{t('local.create_go')}</Button>
        </form>
      </Card>
      <button type="button" className="text-[13px] font-bold text-body hover:text-ink" onClick={onBack}>{t('common.back')}</button>
    </div>
  )
}

/** Right after the shop is created: the trial has started; the code of this computer can go to the seller at once. */
export function ShopReady({ shop, trialDays, onEnter }: { shop: LocalShop; trialDays: number; onEnter: () => Promise<void> }) {
  const { t } = useI18n()
  const { busy, run } = useAction()
  return (
    <div className="mx-auto flex min-h-screen max-w-md flex-col justify-center gap-4 px-5 py-8">
      <div className="flex items-center justify-between"><Wordmark /><LangSwitch /></div>
      <Card className="p-6">
        <Check className="h-8 w-8 rounded-full bg-ok p-1.5 text-white" />
        <h1 className="mt-3 text-[22px] font-extrabold tracking-tight text-ink">{t('local.ready_title', { shop: shop.summary?.shop?.name ?? '' })}</h1>
        <p className="mt-1 text-[14px] text-body">{t('local.create_sub', { n: trialDays })}</p>
        <div className="mt-4 rounded-btn border border-line bg-panel px-3 py-2">
          <div className="text-[12.5px] font-semibold text-body">{t('local.device_code')}</div>
          <div className="num text-[22px] font-extrabold tracking-[.08em] text-ink" dir="ltr">{shop.device}</div>
          <p className="mt-1 text-[12.5px] text-body">{t('local.ready_send_sub')}</p>
        </div>
        <div className="mt-3"><SendCode shop={shop} /></div>
        <Button className="mt-5 w-full" arrow busy={busy} onClick={() => run(onEnter)}>{t('local.ready_enter')}</Button>
      </Card>
    </div>
  )
}

/** Dots for a PIN being typed, and the number pad; the keyboard's digits, Backspace and Enter work too. */
export function PinEntry({ pin, setPin, onEnter, disabled }: { pin: string; setPin: (fn: (p: string) => string) => void; onEnter: () => void; disabled?: boolean }) {
  const key = useCallback((k: string) => {
    if (disabled) return
    setPin((p) => (k === '⌫' ? p.slice(0, -1) : p.length < 6 ? p + k : p))
  }, [disabled, setPin])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return
      if (/^[0-9]$/.test(e.key)) key(e.key)
      else if (e.key === 'Backspace') key('⌫')
      else if (e.key === 'Enter') onEnter()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [key, onEnter])
  return (
    <div className="mx-auto max-w-[260px] space-y-4">
      <div className="flex justify-center gap-2" dir="ltr" aria-hidden>
        {Array.from({ length: 6 }).map((_, i) => <i key={i} className={cx('h-3.5 w-3.5 rounded-full border-2', i < pin.length ? 'border-brand bg-brand' : i < 4 ? 'border-ink/40' : 'border-line')} />)}
      </div>
      <NumPad onKey={key} />
    </div>
  )
}

/** Who is at the keyboard: tap your name, type your PIN. */
export function PinSignIn({ shop, onSignedIn, invite, inviteBroken, onInviteDone, codeWaiting, onPractice }: {
  shop: LocalShop
  onSignedIn: () => Promise<void>
  /** An invitation opened on a computer that already has its shop: it may only add a reference and the seller's contact. */
  invite?: Invite | null
  inviteBroken?: boolean
  onInviteDone?: () => void
  /** A licence code came in the address: it is offered once someone allowed to activate it signs in. */
  codeWaiting?: boolean
  /** Opens the demonstration shop to practise on, beside this one. */
  onPractice?: () => Promise<void>
}) {
  const { t, time } = useI18n()
  const keep = useAction()
  const practise = useAction()
  const [people, setPeople] = useState<Person[] | null>(null)
  const [who, setWho] = useState<Person | null>(null)
  const [pin, setPin] = useState('')
  const [answer, setAnswer] = useState<SignInResult | null>(null)
  const [busy, setBusy] = useState(false)
  const [forgot, setForgot] = useState(false)
  const load = useCallback(() => { shop.people().then(setPeople, () => setPeople([])) }, [shop])
  useEffect(load, [load, shop.version])
  // A locked or PIN-less person hears why at once, before typing a PIN that cannot work.
  const pick = (p: Person) => {
    setWho(p); setPin(''); setForgot(false)
    setAnswer(p.locked_until && Date.parse(p.locked_until) > Date.now() ? { ok: false, reason: 'locked', until: p.locked_until }
      : !p.has_pin && p.role !== 'owner' ? { ok: false, reason: 'no_pin' } : null)
  }
  const enter = useCallback(async () => {
    if (!who || busy || pin.length < 4) return
    setBusy(true)
    try {
      const r = await shop.signIn(who.user_id, pin)
      setPin('')
      if (r.ok) { await onSignedIn(); return }
      setAnswer(r)
      if (r.reason === 'locked') load()
    } finally { setBusy(false) }
  }, [who, busy, pin, shop, onSignedIn, load])
  const sentence = !answer || answer.ok ? null
    : answer.reason === 'wrong_pin' ? t('local.pin_wrong', { n: answer.attempts_left })
    : answer.reason === 'locked' ? t('local.pin_locked', { time: time(answer.until) })
    : answer.reason === 'no_pin' ? t('local.pin_none') : t('local.pin_paused')
  const name = shop.summary?.shop?.name ?? ''
  return (
    <div className="mx-auto flex min-h-screen max-w-3xl flex-col px-5 py-6">
      <header className="flex items-center justify-between gap-3"><Wordmark /><LangSwitch /></header>
      <section className="mt-8 text-center">
        <Kicker>{name}</Kicker>
        <h1 className="mt-3 text-[28px] font-extrabold tracking-tight text-ink">{who ? who.full_name : t('local.who_title')}</h1>
        <p className="mt-1 text-[14px] text-body">{who ? t('local.type_pin') : t('local.who_sub')}</p>
      </section>
      {!who && (inviteBroken || codeWaiting || (invite && shop.inviteAdds(invite))) && (
        <div className="mx-auto mt-5 w-full max-w-lg space-y-2">
          {inviteBroken && <Note tone="warn">{t('local.invite_broken')}</Note>}
          {codeWaiting && <Note tone="brand">{t('local.code_waiting')}</Note>}
          {invite && shop.inviteAdds(invite) && (
            <div className="rounded-btn border border-brand-lav bg-brand-tint px-4 py-3 text-[13.5px] text-ink">
              <div>{t('local.invite_existing')}</div>
              <div className="mt-2 flex flex-wrap gap-2">
                <Button size="sm" busy={keep.busy} onClick={() => keep.run(async () => { await shop.keepInvite(invite); onInviteDone?.() }, t('local.invite_kept'))}>{t('local.invite_keep')}</Button>
                <Button size="sm" variant="ghost" onClick={() => onInviteDone?.()}>{t('local.invite_ignore')}</Button>
              </div>
            </div>
          )}
        </div>
      )}
      {!who ? (
        <>
        <section className="mt-8 grid gap-3 sm:grid-cols-2 md:grid-cols-3">
          {(people ?? []).map((p) => {
            const Icon = ROLE_ICON[p.role]
            return (
              <button key={p.user_id} type="button" onClick={() => pick(p)}
                className="flex items-center gap-3 rounded-card border border-line bg-white p-4 text-start shadow-card transition hover:-translate-y-0.5 hover:border-brand">
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-btn border-2 border-brand text-[16px] font-extrabold text-brand">{p.full_name.slice(0, 1).toUpperCase()}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[15.5px] font-bold text-ink">{p.full_name}</span>
                  <span className="flex items-center gap-1 text-[12.5px] text-body"><Icon className="h-3.5 w-3.5" />{t(`role.${p.role}`)}</span>
                </span>
                {p.locked_until ? <Badge tone="bad"><Lock className="h-3 w-3" />{t('local.locked_badge')}</Badge> : !p.has_pin && <Badge tone="warn">{t('local.no_pin_badge')}</Badge>}
              </button>
            )
          })}
        </section>
        {onPractice && (
          <div className="mt-10 text-center">
            <Button variant="ghost" icon={<GraduationCap className="h-4 w-4" />} busy={practise.busy} onClick={() => practise.run(onPractice)}>{t('local.practice_open')}</Button>
            <p className="mx-auto mt-1 max-w-md text-[12.5px] text-mute">{t('local.practice_sub')}</p>
          </div>
        )}
        </>
      ) : forgot && who.role === 'owner' ? (
        <ForgotPin shop={shop} owner={who} onBack={() => setForgot(false)} onSignedIn={onSignedIn} />
      ) : (
        <Card className="mx-auto mt-6 w-full max-w-sm p-5">
          <PinEntry pin={pin} setPin={setPin} onEnter={() => void enter()} disabled={busy} />
          {sentence && <div className="mt-4"><Note tone={answer && !answer.ok && answer.reason === 'wrong_pin' ? 'warn' : 'bad'}>{sentence}</Note></div>}
          <div className="mt-4 flex gap-2">
            <Button variant="ghost" className="flex-1" onClick={() => { setWho(null); setAnswer(null); setForgot(false); load() }}>{t('local.not_me')}</Button>
            <Button className="flex-1" busy={busy} disabled={pin.length < 4} onClick={() => void enter()}>{t('local.pin_enter')}</Button>
          </div>
          <button type="button" className="mt-4 block w-full text-center text-[13px] font-bold text-brand hover:underline" aria-expanded={forgot}
            onClick={() => setForgot((f) => !f)}>{t('local.forgot')}</button>
          {forgot && who.role !== 'owner' && <div className="mt-3"><Note tone="brand">{t('local.forgot_ask_owner')}</Note></div>}
        </Card>
      )}
    </div>
  )
}

/**
 * The owner forgot their PIN: a new licence code from the seller, made for this computer, proves it is
 * the shop's owner. The code is checked here (signature, computer, not older nor the one in use), then
 * saved, the owner gets the new PIN and is signed in.
 */
function ForgotPin({ shop, owner, onBack, onSignedIn }: { shop: LocalShop; owner: Person; onBack: () => void; onSignedIn: () => Promise<void> }) {
  const { t, tt } = useI18n()
  const [code, setCode] = useState('')
  const [pin, setPin] = useState('')
  const [pin2, setPin2] = useState('')
  const [problem, setProblem] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const digits = (set: (v: string) => void) => (e: React.ChangeEvent<HTMLInputElement>) => { set(e.target.value.replace(/\D/g, '').slice(0, 6)); setProblem(null) }
  const pinNote = pin && !PIN_RE.test(pin) ? t('local.pin_rule') : pin2 && pin2 !== pin ? t('local.pin_mismatch') : null
  const ready = !!code.trim() && PIN_RE.test(pin) && pin === pin2
  const seller = shop.seller
  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!ready || busy) return
    setBusy(true); setProblem(null)
    try {
      const r = await shop.applyCode(code.trim(), pin)
      if (!r.ok) { setProblem(t(`local.code_${r.problem satisfies CodeProblem}`)); return }
      const s = await shop.signIn(owner.user_id, pin)
      if (s.ok) await onSignedIn()
      else setProblem(t('local.pin_paused'))
    } catch (err) {
      setProblem(errorText(err, t, tt))
    } finally { setBusy(false) }
  }
  return (
    <Card className="mx-auto mt-6 w-full max-w-md p-5">
      <div className="flex items-center gap-2 text-[16px] font-extrabold text-ink"><KeyRound className="h-4 w-4 text-brand" />{t('local.forgot_title')}</div>
      <p className="mt-1 text-[13.5px] text-body">{t('local.forgot_sub')}</p>
      <div className="mt-3 rounded-btn border border-line bg-panel px-3 py-2">
        <div className="text-[12.5px] font-semibold text-body">{t('local.device_code')}</div>
        <div className="num text-[20px] font-extrabold tracking-[.08em] text-ink" dir="ltr">{shop.device}</div>
        {seller && (seller.name || seller.phone) && (
          <div className="mt-1 flex flex-wrap items-center gap-x-3 text-[13px] text-body">
            <span>{t('local.seller_title')}{seller.name ? ` : ${seller.name}` : ''}</span>
            {seller.phone && <a className="flex items-center gap-1 font-bold text-brand hover:underline" href={`tel:${seller.phone.replace(/\s+/g, '')}`}><Phone className="h-3.5 w-3.5" /><span dir="ltr">{seller.phone}</span></a>}
          </div>
        )}
        <div className="mt-2"><SendCode shop={shop} /></div>
      </div>
      <form className="mt-4 space-y-3" onSubmit={(e) => void submit(e)}>
        <textarea className="input min-h-[88px] font-mono text-[12.5px]" dir="ltr" spellCheck={false} aria-label={t('local.code_title')} placeholder={t('local.code_title')}
          value={code} onChange={(e) => { setCode(e.target.value); setProblem(null) }} />
        <label className="inline-flex cursor-pointer items-center gap-2 rounded-btn border border-line px-3 py-2 text-[13px] font-bold text-ink hover:bg-panel">
          <FileUp className="h-4 w-4" />{t('local.code_file')}
          <input type="file" className="sr-only" accept=".txt,.hrilic,text/plain" aria-label={t('local.code_file')}
            onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void readFileText(f).then((x) => { setCode(x.trim()); setProblem(null) }) }} />
        </label>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('local.forgot_new_pin')} hint={t('local.pin_hint')}><input className="input num" type="password" inputMode="numeric" autoComplete="new-password" dir="ltr" value={pin} onChange={digits(setPin)} /></Field>
          <Field label={t('local.pin_again')}><input className="input num" type="password" inputMode="numeric" autoComplete="new-password" dir="ltr" value={pin2} onChange={digits(setPin2)} /></Field>
        </div>
        {pinNote && <Note tone="warn">{pinNote}</Note>}
        {problem && <Note tone="bad">{problem}</Note>}
        <Button type="submit" className="w-full" arrow busy={busy} disabled={!ready}>{t('local.forgot_go')}</Button>
      </form>
      <button type="button" className="mt-4 block w-full text-center text-[13px] font-bold text-body hover:text-ink" onClick={onBack}>{t('common.back')}</button>
    </Card>
  )
}
