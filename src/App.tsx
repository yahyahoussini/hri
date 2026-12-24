// Starts the program the way its settings file says (hri-config.json, see lib/config.ts):
//   local  the shop's database on this very computer, a PIN each (the normal way);
//   demo   a made-up shop in memory, to look around;
//   cloud  Supabase, e-mail and password.
// Then signs someone in and shows the screens their role may open.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from 'react'
import { rpc, setDriver } from './lib/api'
import type { Cloud } from './lib/cloud'
import { loadConfig, type Config, type Mode } from './lib/config'
import type { BootStep, Demo } from './lib/demo'
import { useI18n } from './lib/i18n'
import { askToPersist, EngineError, holdTabLock } from './lib/local/engine'
import { saveFile } from './lib/local/files'
import { setRuntime, SINCE_KEY, useRuntime } from './lib/local/runtime'
import { desktop } from './lib/desktop'
import { keepDevices, pickInvite, readInvite, takeAtStart, takeFromAddress, type FromAddress } from './lib/local/setup'
import type { LocalShop, NewShop } from './lib/local/shop'
import { remember } from './lib/local/vault'
import { SessionContext, type Session } from './lib/session'
import type { Ctx } from './lib/types'
import { ApprovalProvider } from './ui/Approval'
import { CameraPanel } from './ui/CameraScan'
import { NAV, navOpen, Shell } from './ui/Shell'
import { ANNEX_RIGHTS } from './lib/local/tills'
import { JoinShop, PhoneHome, RemovedDevice, WaitingCopy } from './screens/Tills'
import { ReportsWatcher } from './screens/reports/Watcher'
import { DevicesWatcher } from './lib/devices/status'
import { Empty } from './ui/kit'
import { BootScreen, ClockScreen, CloudSignIn, DemoSignIn, EngineTrouble, Onboarding, PinSignIn, ShopReady, TabTaken, Welcome } from './screens/SignIn'
import { ActivateCode } from './screens/settings/Licence'
import { RestoreDialog } from './screens/settings/Backup'
import Dashboard from './screens/Dashboard'
import Till from './screens/Till'
import Tickets from './screens/Tickets'
import Customers from './screens/Customers'
import Stock from './screens/Stock'
import CashDays from './screens/CashDays'
import Team from './screens/Team'
import Purchases from './screens/Purchases'
import Charges from './screens/Charges'
import Staff from './screens/Staff'
import Reports from './screens/Reports'
import Settings from './screens/Settings'
import { Lock } from 'lucide-react'

const SCREENS: Record<string, () => ReactElement> = {
  dashboard: Dashboard, reports: Reports, till: Till, tickets: Tickets, customers: Customers, purchases: Purchases, stock: Stock,
  cash: CashDays, charges: Charges, staff: Staff, team: Team, settings: Settings,
}

function useHashRoute(): [string, (id: string) => void] {
  const read = () => window.location.hash.replace(/^#/, '')
  const [route, setRoute] = useState(read)
  useEffect(() => {
    const on = () => setRoute(read())
    window.addEventListener('hashchange', on)
    return () => window.removeEventListener('hashchange', on)
  }, [])
  const go = useCallback((id: string) => { window.location.hash = id }, [])
  return [route, go]
}

type Main = { kind: 'demo'; demo: Demo } | { kind: 'cloud'; cloud: Cloud } | { kind: 'local'; shop: LocalShop }

export default function App() {
  const { t, setLang } = useI18n()
  useRuntime()                                         // the local shop's changes (a restore, a stopped licence) re-render here
  const [step, setStep] = useState<BootStep>('engine')
  const [failed, setFailed] = useState<string | null>(null)
  const [config, setConfig] = useState<Config | null>(null)
  const [main, setMain] = useState<Main | null>(null)
  /** The demo opened from the welcome screen of an installation that has no shop yet. */
  const [aside, setAside] = useState<Demo | null>(null)
  const [taken, setTaken] = useState(false)
  const [trouble, setTrouble] = useState<EngineError | null>(null)
  const [restoreFile, setRestoreFile] = useState<File | null>(null)
  const [ctx, setCtx] = useState<Ctx | null>(null)
  const [signedIn, setSignedIn] = useState(false)
  // "#invite=…" and "#code=…" (from the seller) are taken out of the address before the screens read it.
  const [address, setAddress] = useState<FromAddress>(takeAtStart)
  const invite = useMemo(() => (address.invite ? readInvite(address.invite) : null), [address])
  const [inviteOpen, setInviteOpen] = useState(true)
  const [code, setCode] = useState<string | null>(address.code)
  const [justCreated, setJustCreated] = useState(false)
  /** A new computer joining a shop that has its main till (an annex till or a phone, screens/Tills.tsx). */
  const [joining, setJoining] = useState(false)
  const [route, go] = useHashRoute()
  const started = useRef(false)
  // A licence code opened while the program is already open.
  useEffect(() => {
    const on = () => { const a = takeFromAddress(); if (a.code) setCode(a.code) }
    window.addEventListener('hashchange', on)
    return () => window.removeEventListener('hashchange', on)
  }, [])

  const shop = main?.kind === 'local' ? main.shop : null
  const demo = aside ?? (main?.kind === 'demo' ? main.demo : null)
  const cloud = main?.kind === 'cloud' ? main.cloud : null
  const mode: Mode = aside ? 'demo' : main?.kind ?? 'local'

  const loadCtx = useCallback(async () => { setCtx(await rpc<Ctx>('my_context')) }, [])
  const leave = useCallback(() => { setSignedIn(false); setCtx(null); window.location.hash = '' }, [])

  useEffect(() => {
    if (started.current) return
    started.current = true
    ;(async () => {
      const cfg = await loadConfig()
      setConfig(cfg)
      setRuntime({ config: cfg })
      if (cfg.mode === 'cloud') {
        const { cloudDriver } = await import('./lib/cloud')
        const c = cloudDriver(cfg.supabaseUrl!, cfg.supabaseAnonKey!)
        setDriver(c)
        setMain({ kind: 'cloud', cloud: c })
        const { data } = await c.client.auth.getSession()
        if (data.session) { await loadCtx(); setSignedIn(true) }
        c.client.auth.onAuthStateChange((_e, session) => {
          if (session) loadCtx().then(() => setSignedIn(true)).catch(() => {})
          else { setSignedIn(false); setCtx(null) }
        })
      } else if (cfg.mode === 'demo') {
        const { bootDemo } = await import('./lib/demo')
        const d = await bootDemo(setStep)
        setDriver(d)
        setRuntime({ demo: d })
        setMain({ kind: 'demo', demo: d })
      } else {
        if (!(await holdTabLock('hri-shop'))) { setTaken(true); return }
        const { openLocalShop } = await import('./lib/local/shop')
        let s: LocalShop
        try {
          s = await openLocalShop(cfg, { onStep: setStep })
        } catch (e) {
          if (e instanceof EngineError) { setTrouble(e); return }
          throw e
        }
        setDriver(s)
        setRuntime({ shop: s })
        // First start from the seller's invitation: the shop's language and the devices are taken at once.
        if (!s.org && invite) {
          if (invite.lang) setLang(invite.lang)
          keepDevices(invite.devices)
        }
        setMain({ kind: 'local', shop: s })
        void askToPersist()
        s.startTimers()
        // The independent licence locks and the self-repair of the shop's rules (src/lib/guard).
        void import('./lib/guard').then((g) => g.startGuards(s)).catch(() => {})
      }
    })().catch((e) => setFailed(String(e?.message ?? e)))
  }, [loadCtx]) // eslint-disable-line react-hooks/exhaustive-deps -- runs once, at start

  // ───────── The local shop, while someone works ─────────
  // A restore or the idle lock signs the person out; a licence stopped or brought back changes what the screens allow.
  // A code that arrived from the seller's server (a renewal) changes the licence's number and dates the same way.
  const shopState = shop?.summary?.shop?.state ?? null
  const shopLicence = shop?.summary?.shop?.licence_id ?? null
  const shopUser = shop?.userId ?? null
  const followed = useRef('')
  useEffect(() => {
    if (!shop || aside || !signedIn) return
    if (shopUser === null) { leave(); return }
    const m = ctx?.memberships[0]
    if (!m || !shopState) return
    if (m.licence.state === shopState && (m.licence.id ?? null) === shopLicence) return
    // Asked once for each change, so a difference that stays never turns into a loop.
    const mark = `${shopState}|${shopLicence ?? ''}`
    const was = followed.current
    followed.current = mark
    if (m.licence.state !== shopState || was !== mark) void loadCtx().catch(() => {})
  }, [shop, aside, signedIn, shopUser, shopState, shopLicence, ctx, leave, loadCtx])

  // The screen locks itself after the idle time the owner chose (0 = never).
  const idle = shop?.summary?.idle_minutes ?? 0
  useEffect(() => {
    if (!shop || aside || !signedIn || idle <= 0) return
    let last = Date.now()
    const seen = () => { last = Date.now() }
    const events = ['pointerdown', 'keydown', 'wheel', 'touchstart'] as const
    for (const e of events) window.addEventListener(e, seen, { passive: true })
    const timer = setInterval(() => { if (Date.now() - last > idle * 60_000) shop.setUser(null) }, 10_000)
    return () => { for (const e of events) window.removeEventListener(e, seen); clearInterval(timer) }
  }, [shop, aside, signedIn, idle])

  const signOut = useCallback(() => {
    if (demo) { demo.setUser(null); leave() }
    else if (shop) shop.setUser(null)                 // the effect above sees that nobody is signed in
    else cloud?.client.auth.signOut()
  }, [demo, shop, cloud, leave])

  const closeDemo = useCallback(() => {
    if (shop) setDriver(shop)
    setRuntime({ demo: null, practice: null })
    setAside(null)
    leave()
  }, [shop, leave])
  /**
   * The demonstration shop, in memory, beside the shop on this computer: from the welcome screen (to look around
   * first) or from the sign-in of an installed shop ("Mode entraînement", to train a new cashier). The calls go to
   * the demonstration's own database; the shop's database is not touched until the way back.
   */
  const openDemo = useCallback(async (practice = false) => {
    const { bootDemo } = await import('./lib/demo')
    const d = await bootDemo()
    setDriver(d)
    setRuntime({ demo: d, practice: practice ? closeDemo : null })
    setAside(d)
  }, [closeDemo])

  const m = ctx?.memberships[0] ?? null
  // On an annex till, people sell and keep their till day; the rest is done at the main till.
  const annex = !aside && shop?.meshDevice?.role === 'annex'
  const session = useMemo<Session | null>(() => {
    if (!ctx || !m) return null
    const can = (p: string) => m.permissions.includes(p) && (!annex || ANNEX_RIGHTS.has(p))
    return {
      ctx, m, org: m.org_id, can,
      has: (part: string) => m.modules.includes(part),
      name: ctx.profile?.full_name || ctx.email || '—',
      register: m.registers[0] ?? null,
      reload: loadCtx,
      go,
      signOut,
      demoUsers: demo?.users ?? null,
      mode,
    }
  }, [ctx, m, loadCtx, signOut, demo, go, mode, annex])

  if (failed) return <BootScreen step={step} error={failed} />
  if (taken) return <TabTaken />
  if (trouble) {
    return <EngineTrouble newer={trouble.problem === 'newer_data'} onRescue={async () => {
      const { rescueBackup } = await import('./lib/local/shop')
      const b = await rescueBackup(trouble.db)
      await saveFile(b.name, b.text)
    }} />
  }
  if (!main || !config) return <BootScreen step={step} />
  // The computer's date is behind the last one seen: one plain screen until it is set right; whoever was signed in stays signed in.
  if (shop && !aside && shop.hold === 'clock') return <ClockScreen shop={shop} />

  const inviteBroken = !!address.invite && !invite && inviteOpen
  // A paired device the main till removed, or one still waiting for the main till's first copy.
  if (shop && !aside && shop.meshDevice?.removed) return <RemovedDevice shop={shop} />
  if (shop && !aside && shop.meshDevice && !shop.org) return <WaitingCopy />
  if (!signedIn || !ctx) {
    if (demo) {
      return <DemoSignIn users={demo.users} onBack={aside ? closeDemo : undefined} practice={!!aside && !!shop?.org}
        onPick={async (u) => { demo.setUser(u.id); await loadCtx(); setSignedIn(true) }} />
    }
    if (shop) {
      if (justCreated && shop.org) {
        return <ShopReady shop={shop} trialDays={config.trialDays} onEnter={async () => { await loadCtx(); setJustCreated(false); setSignedIn(true) }} />
      }
      if (!shop.org && joining) return <JoinShop shop={shop} onBack={() => setJoining(false)} />
      if (!shop.org) {
        return (
          <>
            <Welcome trialDays={config.trialDays} onRestore={setRestoreFile} onDemo={() => openDemo(false)} invite={invite} inviteBroken={inviteBroken}
              onLink={desktop() ? (text) => { const got = pickInvite(text); if (got) setAddress({ invite: got, code: null }); return !!got } : undefined}
              onJoin={config.server ? () => setJoining(true) : undefined}
              onCreate={async (input: NewShop) => {
                await shop.createShop(input)
                remember(SINCE_KEY, new Date().toISOString())
                setInviteOpen(false)
                setJustCreated(true)
              }} />
            {restoreFile && <RestoreDialog file={restoreFile} onClose={() => setRestoreFile(null)}
              onDone={() => { remember(SINCE_KEY, new Date().toISOString()); setRestoreFile(null) }} />}
          </>
        )
      }
      return <PinSignIn shop={shop} onSignedIn={async () => { await loadCtx(); setSignedIn(true) }}
        invite={inviteOpen ? invite : null} inviteBroken={inviteBroken} onInviteDone={() => setInviteOpen(false)} codeWaiting={!!code}
        onPractice={() => openDemo(true)} />
    }
    return <CloudSignIn cloud={cloud!} />
  }
  if (!session) return <Onboarding ctx={ctx} onDone={loadCtx} onSignOut={signOut} />

  // A phone shows one page: prices, stock and counting.
  if (shop && !aside && shop.meshDevice?.role === 'phone') {
    return <SessionContext.Provider value={session}><PhoneHome shop={shop} /><CameraPanel /></SessionContext.Provider>
  }
  const allowed = NAV.filter((n) => navOpen(session, n))
  const current = allowed.find((n) => n.id === route) ?? (route && NAV.some((n) => n.id === route) ? null : allowed[0])
  const Screen = current ? SCREENS[current.id] : null

  return (
    <SessionContext.Provider value={session}>
      <ApprovalProvider>
        <Shell route={current?.id ?? route} go={go}>
          <ReportsWatcher quiet={current?.id === 'till'} />
          <DevicesWatcher />
          <CameraPanel />
          {Screen ? <Screen key={session.ctx.user_id} /> : (
            <Empty icon={<Lock className="h-5 w-5" />} title={t('shell.no_access')} sub={t('shell.no_access_sub')} />
          )}
          {code && shop && !aside && session.can('org.manage') && (
            <ActivateCode shop={shop} code={code} onDone={(applied) => { setCode(null); if (applied) void loadCtx() }} />
          )}
        </Shell>
      </ApprovalProvider>
    </SessionContext.Provider>
  )
}
