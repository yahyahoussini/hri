// Starts the data layer (the in-browser demo, or Supabase when its keys are set),
// signs someone in, then shows the screens their role may open.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from 'react'
import { rpc, setDriver } from './lib/api'
import type { Cloud } from './lib/cloud'
import type { BootStep, Demo } from './lib/demo'
import { useI18n } from './lib/i18n'
import { SessionContext, type Session } from './lib/session'
import type { Ctx } from './lib/types'
import { ApprovalProvider } from './ui/Approval'
import { NAV, Shell } from './ui/Shell'
import { Empty } from './ui/kit'
import { BootScreen, CloudSignIn, DemoSignIn, Onboarding } from './screens/SignIn'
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

export default function App() {
  const { t } = useI18n()
  const [step, setStep] = useState<BootStep>('engine')
  const [failed, setFailed] = useState<string | null>(null)
  const [demo, setDemo] = useState<Demo | null>(null)
  const [cloud, setCloud] = useState<Cloud | null>(null)
  const [ctx, setCtx] = useState<Ctx | null>(null)
  const [signedIn, setSignedIn] = useState(false)
  const [route, go] = useHashRoute()
  const started = useRef(false)

  const loadCtx = useCallback(async () => { setCtx(await rpc<Ctx>('my_context')) }, [])

  useEffect(() => {
    if (started.current) return
    started.current = true
    const url = import.meta.env.VITE_SUPABASE_URL, key = import.meta.env.VITE_SUPABASE_ANON_KEY
    ;(async () => {
      if (url && key) {
        const { cloudDriver } = await import('./lib/cloud')
        const c = cloudDriver(url, key)
        setDriver(c)
        setCloud(c)
        const { data } = await c.client.auth.getSession()
        if (data.session) { await loadCtx(); setSignedIn(true) }
        c.client.auth.onAuthStateChange((_e, session) => {
          if (session) loadCtx().then(() => setSignedIn(true)).catch(() => {})
          else { setSignedIn(false); setCtx(null) }
        })
      } else {
        const { bootDemo } = await import('./lib/demo')
        const d = await bootDemo(setStep)
        setDriver(d)
        setDemo(d)
      }
    })().catch((e) => setFailed(String(e?.message ?? e)))
  }, [loadCtx])

  const signOut = useCallback(() => {
    if (demo) { demo.setUser(null); setSignedIn(false); setCtx(null); window.location.hash = '' }
    else cloud?.client.auth.signOut()
  }, [demo, cloud])

  const m = ctx?.memberships[0] ?? null
  const session = useMemo<Session | null>(() => {
    if (!ctx || !m) return null
    const can = (p: string) => m.permissions.includes(p)
    return {
      ctx, m, org: m.org_id, can,
      has: (part: string) => m.modules.includes(part),
      name: ctx.profile?.full_name || ctx.email || '—',
      register: m.registers[0] ?? null,
      reload: loadCtx,
      go,
      signOut,
      demoUsers: demo?.users ?? null,
    }
  }, [ctx, m, loadCtx, signOut, demo, go])

  if (failed) return <BootScreen step={step} error={failed} />
  if (!demo && !cloud) return <BootScreen step={step} />

  if (!signedIn || !ctx) {
    if (demo) {
      return <DemoSignIn users={demo.users} onPick={async (u) => { demo.setUser(u.id); await loadCtx(); setSignedIn(true) }} />
    }
    return <CloudSignIn cloud={cloud!} />
  }
  if (!session) return <Onboarding ctx={ctx} onDone={loadCtx} onSignOut={signOut} />

  const allowed = NAV.filter((n) => session.can(n.perm))
  const current = allowed.find((n) => n.id === route) ?? (route && NAV.some((n) => n.id === route) ? null : allowed[0])
  const Screen = current ? SCREENS[current.id] : null

  return (
    <SessionContext.Provider value={session}>
      <ApprovalProvider>
        <Shell route={current?.id ?? route} go={go}>
          {Screen ? <Screen key={session.ctx.user_id} /> : (
            <Empty icon={<Lock className="h-5 w-5" />} title={t('shell.no_access')} sub={t('shell.no_access_sub')} />
          )}
        </Shell>
      </ApprovalProvider>
    </SessionContext.Provider>
  )
}
