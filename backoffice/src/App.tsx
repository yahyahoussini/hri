// The back office: opens its own database, then first start, sign-in, and the screens.
// The signed-in account lives only in this page's memory: a reload or the automatic lock asks again.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { HriError } from '../../src/lib/api'
import { useI18n } from '../../src/lib/i18n'
import { Note, Spinner } from '../../src/ui/kit'
import { forgetKey, setIdleMinutes } from './lib/signing'
import { call, openStore, signOut } from './lib/store'
import './texts'
import { PAGE_RIGHT, SessionCtx, type Me, type Page, type Session } from './ui/bits'
import { Frame } from './ui/Frame'
import { FirstStart } from './screens/FirstStart'
import { SignIn } from './screens/SignIn'
import { Today } from './screens/Today'
import { Clients } from './screens/Clients'
import { ClientFile } from './screens/ClientFile'
import { Licences } from './screens/Licences'
import { Money } from './screens/Money'
import { Backups } from './screens/Backups'
import { Analytics } from './screens/Analytics'
import { Access } from './screens/Access'
import { Journal } from './screens/Journal'
import { Safety } from './screens/Safety'
import { Setup } from './screens/Setup'
import { Watch } from './screens/Watch'

const LAST_EMAIL = 'hri.bo.email'
const rememberEmail = (e: string) => { try { localStorage.setItem(LAST_EMAIL, e) } catch { /* private window */ } }
const lastEmail = () => { try { return localStorage.getItem(LAST_EMAIL) ?? '' } catch { return '' } }

export default function App() {
  const { t } = useI18n()
  const [boot, setBoot] = useState<'opening' | 'failed' | 'first' | 'signin' | 'in'>('opening')
  const [actor, setActor] = useState<string | null>(null)
  const [me, setMe] = useState<Me | null>(null)
  const [page, setPage] = useState<{ page: Page; param: string | null }>({ page: 'today', param: null })
  const [email, setEmail] = useState(lastEmail)
  const lastMove = useRef(Date.now())

  useEffect(() => {
    let alive = true
    openStore()
      .then(() => call<{ has_owner: boolean }>('bo_state'))
      .then((st) => { if (alive) setBoot(st.has_owner ? 'signin' : 'first') })
      .catch(() => { if (alive) setBoot('failed') })
    return () => { alive = false }
  }, [])

  const lock = useCallback(() => {
    forgetKey()
    void signOut()
    setActor(null)
    setMe(null)
    setPage({ page: 'today', param: null })
    setBoot('signin')
  }, [])

  const enter = useCallback(async (id: string, mail: string) => {
    const m = await call<Me>('bo_me', { p_actor: id })
    rememberEmail(mail)
    setEmail(mail)
    lastMove.current = Date.now()
    setActor(id)
    setMe(m)
    setPage({ page: 'today', param: null })
    setBoot('in')
  }, [])

  useEffect(() => { if (me) setIdleMinutes(me.sign_idle_minutes) }, [me])

  // The automatic lock: after the minutes set in the settings with nothing touched.
  useEffect(() => {
    if (boot !== 'in' || !me) return
    const touch = () => { lastMove.current = Date.now() }
    const events = ['pointerdown', 'keydown', 'wheel', 'touchstart'] as const
    for (const e of events) window.addEventListener(e, touch, { passive: true })
    const timer = setInterval(() => {
      if (Date.now() - lastMove.current > me.auto_lock_minutes * 60_000) lock()
    }, 15_000)
    return () => {
      for (const e of events) window.removeEventListener(e, touch)
      clearInterval(timer)
    }
  }, [boot, me, lock])

  const session = useMemo<Session | null>(() => {
    if (!actor || !me) return null
    const api = async <T,>(fn: string, args: Record<string, unknown> = {}): Promise<T> => {
      try {
        return await call<T>(fn, { p_actor: actor, ...args })
      } catch (e) {
        if (e instanceof HriError && e.code === 'bo_not_signed_in') lock()
        throw e
      }
    }
    return {
      me,
      can: (right: string) => me.rights.includes(right),
      api,
      refresh: async () => setMe(await call<Me>('bo_me', { p_actor: actor })),
      lock,
      page: page.page,
      param: page.param,
      go: (p: Page, param: string | null = null) => setPage({ page: p, param }),
    }
  }, [actor, me, page, lock])

  if (boot === 'opening') return <Spinner label={t('bo.boot.opening')} />
  if (boot === 'failed') return <div className="mx-auto max-w-lg p-6"><Note tone="bad">{t('bo.boot.failed')}</Note></div>
  if (boot === 'first') return <FirstStart onDone={enter} />
  if (boot === 'signin' || !session) return <SignIn email={email} onIn={enter} />

  const current: Page = session.can(PAGE_RIGHT[session.page]) ? session.page : 'today'
  return (
    <SessionCtx.Provider value={session}>
      <Frame current={current}>
        {current === 'today' && <Today />}
        {current === 'clients' && <Clients />}
        {current === 'client' && session.param && <ClientFile key={session.param} id={session.param} />}
        {current === 'licences' && <Licences />}
        {current === 'money' && <Money />}
        {current === 'backups' && <Backups />}
        {current === 'analytics' && <Analytics />}
        {current === 'access' && <Access />}
        {current === 'journal' && <Journal />}
        {current === 'safety' && <Safety />}
        {current === 'setup' && <Setup />}
        {current === 'watch' && <Watch />}
      </Frame>
    </SessionCtx.Provider>
  )
}
