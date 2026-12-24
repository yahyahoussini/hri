// The frame around every screen: navigation that shows only what the signed-in
// role may open, the shop's name, the language switch and the way out.
import { useEffect, useState, type ReactNode } from 'react'
import { BarChart3, Download, Ellipsis, HandCoins, LayoutDashboard, LogOut, Package, PanelLeftClose, PanelLeftOpen, Receipt, ReceiptText, Settings, ShieldCheck, ShoppingCart, Truck, Users, Wallet, WifiOff, type LucideIcon } from 'lucide-react'
import { rpc } from '../lib/api'
import { useDevicePrefs } from '../lib/devices/prefs'
import { useI18n } from '../lib/i18n'
import { daysLeft, lastDay } from '../lib/licence'
import { recall } from '../lib/local/vault'
import { runtime, setRuntime, SINCE_KEY, useRuntime } from '../lib/local/runtime'
import { useSession } from '../lib/session'
import { settingsTab } from '../screens/Settings'
import { mayPair } from '../lib/local/tills'
import type { Lang } from '../lib/types'
import { Badge, cx, useLoad } from './kit'

/** The menu, in six groups plus the shop's settings. An entry shows only to those who hold its right, and a right belongs to nobody when the client did not take its part. */
export const NAV_GROUPS = ['steer', 'sell', 'buy', 'stock', 'money', 'people', 'setup'] as const
export type NavGroup = (typeof NAV_GROUPS)[number]
export interface NavItem { id: string; icon: LucideIcon; perm: string; group: NavGroup }
export const NAV: NavItem[] = [
  { id: 'dashboard', icon: LayoutDashboard, perm: 'reports.view', group: 'steer' },
  { id: 'reports', icon: BarChart3, perm: 'reports.periods', group: 'steer' },
  { id: 'till', icon: ShoppingCart, perm: 'sales.create', group: 'sell' },
  { id: 'tickets', icon: Receipt, perm: 'sales.create', group: 'sell' },
  { id: 'customers', icon: HandCoins, perm: 'customers.view', group: 'sell' },
  { id: 'purchases', icon: Truck, perm: 'purchases.manage', group: 'buy' },
  { id: 'stock', icon: Package, perm: 'catalog.view', group: 'stock' },
  { id: 'cash', icon: Wallet, perm: 'cash.manage', group: 'money' },
  { id: 'charges', icon: ReceiptText, perm: 'expenses.manage', group: 'money' },
  { id: 'staff', icon: Users, perm: 'staff.manage', group: 'people' },
  { id: 'team', icon: ShieldCheck, perm: 'team.manage_cashiers', group: 'people' },
  { id: 'settings', icon: Settings, perm: 'org.manage', group: 'setup' },
]
/** A phone shows five tabs: the screens used standing at the counter come first, the rest sit under "More". */
const PHONE_FIRST = ['dashboard', 'till', 'tickets', 'customers', 'stock']
const phoneRank = (n: NavItem) => { const i = PHONE_FIRST.indexOf(n.id); return i < 0 ? PHONE_FIRST.length + NAV.indexOf(n) : i }

export function Wordmark({ small }: { small?: boolean }) {
  return (
    <span className={cx('inline-flex items-baseline gap-1.5 font-extrabold tracking-tight text-ink', small ? 'text-[20px]' : 'text-[26px]')} dir="ltr">
      <span>H<span className="text-brand">RI</span></span>
      <span className="font-ar text-[.62em] font-bold text-brand">الهري</span>
    </span>
  )
}

export function LangSwitch({ className }: { className?: string }) {
  const { lang, setLang } = useI18n()
  const opts: Array<[Lang, string]> = [['fr', 'FR'], ['ar', 'ع'], ['en', 'EN']]
  return (
    <div className={cx('inline-flex rounded-full border border-line bg-white p-0.5', className)} dir="ltr">
      {opts.map(([l, label]) => (
        <button key={l} type="button" onClick={() => setLang(l)} aria-pressed={lang === l}
          className={cx('min-w-[34px] rounded-full px-2 py-1 text-[12px] font-bold transition', lang === l ? 'bg-brand text-white' : 'text-body hover:text-ink')}>
          {label}
        </button>
      ))}
    </div>
  )
}

/** May the signed-in person open this entry? Its right, or, for the settings, a gérant who pairs the shop's devices. */
export const navOpen = (s: { can: (p: string) => boolean; m: { role: string }; mode?: string }, n: NavItem): boolean =>
  s.can(n.perm) || (n.id === 'settings' && mayPair(s))

export function Shell({ route, go, children }: { route: string; go: (id: string) => void; children: ReactNode }) {
  const { t, date } = useI18n()
  const s = useSession()
  // The same words on the phone's top bar and on the desktop's side bar.
  const leave = s.demoUsers ? t('nav.switch_role') : s.mode === 'local' ? t('local.switch_person') : t('nav.sign_out')
  const rt = useRuntime()
  const items = NAV.filter((n) => navOpen(s, n))
  const roleTone = s.m.role === 'owner' ? 'brand' : s.m.role === 'gerant' ? 'ok' : 'neutral'
  const [more, setMore] = useState(false)   // the phone's "More" list, for the screens past the fifth
  // The side menu folds to its icons on this computer, to leave the width to the till or to a wide table.
  const [prefs, putPrefs] = useDevicePrefs()
  const rail = prefs.navRail
  const initials = s.name.split(' ').map((w) => w[0]).slice(0, 2).join('')
  const phone = [...items].sort((a, b) => phoneRank(a) - phoneRank(b))
  const rest = phone.slice(5)

  return (
    <div className="min-h-screen lg:flex">
      {/* Side navigation (desktop and tablet) */}
      <aside data-rail={rail ? '' : undefined} className={cx('no-print sticky top-0 hidden h-screen shrink-0 flex-col border-e border-line bg-white/85 backdrop-blur lg:flex', rail ? 'w-[68px]' : 'w-[248px]')}>
        <div className={cx('flex items-center pb-3 pt-5', rail ? 'justify-center px-2' : 'justify-between gap-2 ps-5 pe-3')}>
          {!rail && <Wordmark small />}
          <button type="button" data-testid="nav-fold" aria-pressed={rail} aria-label={t(rail ? 'ux.menu_open' : 'ux.menu_fold')} title={t(rail ? 'ux.menu_open' : 'ux.menu_fold')}
            onClick={() => putPrefs({ navRail: !rail })} className="rounded-btn p-2 text-body hover:bg-panel hover:text-ink">
            {rail ? <PanelLeftOpen className="h-[18px] w-[18px] rtl:rotate-180" /> : <PanelLeftClose className="h-[18px] w-[18px] rtl:rotate-180" />}
          </button>
        </div>
        {!rail && (
          <div className="mx-3 mb-3 rounded-btn border border-line bg-panel/60 px-3 py-2.5">
            <div className="truncate text-[14px] font-bold text-ink">{s.m.org_name}</div>
            <div className="truncate text-[12px] text-body">{s.m.city}{s.register ? ` · ${s.register.name}` : ''}</div>
          </div>
        )}
        <nav className={cx('thin-scroll flex-1 overflow-y-auto overscroll-contain pb-2', rail ? 'px-2' : 'px-3')}>
          {NAV_GROUPS.map((g, gi) => {
            const list = items.filter((n) => n.group === g)
            if (list.length === 0) return null
            return (
              <div key={g} className="mb-1.5">
                {rail ? (gi > 0 && <div className="mx-2 my-1.5 border-t border-line" aria-hidden />)
                  : <div className="px-3 pb-0.5 pt-1.5 text-[10.5px] font-extrabold uppercase tracking-[.09em] text-mute">{t(`nav.group.${g}`)}</div>}
                <div className="space-y-0.5">
                  {list.map((n) => (
                    <button key={n.id} type="button" onClick={() => go(n.id)} title={rail ? t(`nav.${n.id}`) : undefined} aria-label={rail ? t(`nav.${n.id}`) : undefined} aria-current={route === n.id ? 'page' : undefined}
                      className={cx('flex w-full items-center rounded-btn text-start text-[14px] font-bold transition', rail ? 'justify-center px-0 py-2.5' : 'gap-3 px-3 py-2',
                        route === n.id ? 'bg-brand text-white shadow-[0_8px_18px_-10px_rgba(26,27,191,.8)]' : 'text-body hover:bg-brand-tint hover:text-brand')}>
                      <n.icon className={cx('shrink-0', rail ? 'h-5 w-5' : 'h-[18px] w-[18px]')} />{!rail && t(`nav.${n.id}`)}
                    </button>
                  ))}
                </div>
              </div>
            )
          })}
        </nav>
        {rail ? (
          <div className="flex flex-col items-center gap-2 border-t border-line p-2">
            {!rt.online && <WifiOff className="h-4 w-4 text-warn" aria-label={t('local.offline')} />}
            <div title={`${s.name} · ${t(`role.${s.m.role}`)}`} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-brand-tint text-[13px] font-extrabold text-brand">{initials}</div>
            <button type="button" onClick={s.signOut} aria-label={leave} title={leave} className="rounded-btn p-2 text-body hover:bg-panel hover:text-ink"><LogOut className="h-4 w-4 rtl:rotate-180" /></button>
          </div>
        ) : (
          <div className="space-y-3 border-t border-line p-3">
            <NetAndInstall />
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-brand-tint text-[13px] font-extrabold text-brand">
                {initials}
              </div>
              <div className="min-w-0 flex-1">
                <div className="truncate text-[13.5px] font-bold text-ink">{s.name}</div>
                <Badge tone={roleTone}>{t(`role.${s.m.role}`)}</Badge>
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <LangSwitch />
              <button type="button" onClick={s.signOut} className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-btn px-2 py-1.5 text-[12.5px] font-bold text-body hover:bg-panel hover:text-ink">
                <LogOut className="h-4 w-4 rtl:rotate-180" />{leave}
              </button>
            </div>
          </div>
        )}
      </aside>

      <div className="min-w-0 flex-1">
        {/* Top bar (phone) */}
        <header className="no-print sticky top-0 z-20 flex items-center gap-2 border-b border-line bg-white/90 px-4 py-2.5 backdrop-blur lg:hidden">
          <Wordmark small />
          <div className="min-w-0 flex-1 truncate text-end text-[12.5px] font-bold text-body">{s.name.split(' ')[0]} · {t(`role.${s.m.role}`)}</div>
          {!rt.online && <WifiOff className="h-4 w-4 shrink-0 text-warn" aria-label={t('local.offline')} />}
          <LangSwitch />
          <button type="button" onClick={s.signOut} className="rounded-btn p-2 text-body hover:bg-panel" aria-label={leave} title={leave}><LogOut className="h-4 w-4 rtl:rotate-180" /></button>
        </header>

        <FrameBars />
        {s.m.licence.state === 'trial' && s.m.trial_ends_at && (daysLeft(s.m.trial_ends_at) ?? 0) > WARN_DAYS && (
          <div className="no-print border-b border-brand-lav bg-brand-tint px-4 py-1.5 text-center text-[12.5px] font-semibold text-brand">
            {t('shell.trial', { date: date(s.m.trial_ends_at) })}
          </div>
        )}
        <main className="mx-auto max-w-[1400px] px-4 pb-28 pt-5 sm:px-6 lg:pb-10">{children}</main>
      </div>

      {/* What "More" opens on a phone. It sits outside the bar, whose blur would otherwise pin it inside. */}
      {more && rest.length > 1 && (
        <>
          <button type="button" aria-label={t('common.cancel')} onClick={() => setMore(false)} className="no-print fixed inset-0 z-30 cursor-default lg:hidden" />
          <div role="menu" className="no-print fixed bottom-[62px] end-2 z-40 thin-scroll max-h-[70vh] w-64 overflow-y-auto rounded-card border border-line bg-white shadow-pop lg:hidden">
            {rest.map((n) => (
              <button key={n.id} type="button" role="menuitem" onClick={() => { setMore(false); go(n.id) }}
                className={cx('flex w-full items-center gap-3 border-b border-line px-4 py-3 text-start text-[14px] font-bold last:border-b-0', route === n.id ? 'text-brand' : 'text-ink')}>
                <n.icon className="h-5 w-5 shrink-0" />{t(`nav.${n.id}`)}
              </button>
            ))}
          </div>
        </>
      )}

      {/* Bottom tabs (phone) */}
      <nav className="no-print fixed inset-x-0 bottom-0 z-30 flex border-t border-line bg-white/95 backdrop-blur lg:hidden">
        {phone.slice(0, 5).map((n) => (
          <button key={n.id} type="button" onClick={() => go(n.id)}
            className={cx('flex min-w-0 flex-1 flex-col items-center gap-0.5 px-1 py-2 text-[10.5px] font-bold', route === n.id ? 'text-brand' : 'text-mute')}>
            <n.icon className="h-5 w-5" /><span className="max-w-full truncate">{t(`nav.${n.id}.short`)}</span>
          </button>
        ))}
        {rest.length > 0 && (
          <button type="button" aria-expanded={rest.length > 1 ? more : undefined} onClick={() => (rest.length > 1 ? setMore((open) => !open) : go(rest[0].id))}
            className={cx('flex min-w-0 flex-1 flex-col items-center gap-0.5 px-1 py-2 text-[10.5px] font-bold', more || rest.some((n) => n.id === route) ? 'text-brand' : 'text-mute')}>
            <Ellipsis className="h-5 w-5" /><span className="max-w-full truncate">{t('nav.more')}</span>
          </button>
        )}
      </nav>
    </div>
  )
}

// ───────── Bars across the top of every screen: the licence, the clock, backups, a new version ─────────
const WARN_DAYS = 10
const BACKUP_DAYS = 3
const DAY = 86_400_000
const BAR = { warn: 'border-warn/30 bg-warn-tint text-warn', bad: 'border-bad/30 bg-bad-tint text-bad', brand: 'border-brand-lav bg-brand-tint text-brand' } as const

interface Bar { key: string; tone: keyof typeof BAR; text: string; tab?: 'licence' | 'backup'; action?: { label: string; run: () => void } }

/** What the shop must know now: a licence that ends soon or has ended, a clock set back, no recent backup, a new version ready. */
export function FrameBars() {
  const { t, date } = useI18n()
  const s = useSession()
  const rt = useRuntime()
  const L = s.m.licence
  const bars: Bar[] = []
  const shop = s.mode === 'local' ? rt.shop : null
  // A licence that ended while a till day was open: that day may finish (see the database's hri.licence_overtime).
  const ended = L.state === 'trial_ended' || L.state === 'ended'
  const [tick, setTick] = useState(0)
  useEffect(() => {
    if (!ended) return
    const id = setInterval(() => setTick((n) => n + 1), 60_000)
    return () => clearInterval(id)
  }, [ended])
  const overtime = useLoad(() => (ended ? rpc<{ until: string | null }>('licence_overtime', { p_org: s.org }) : Promise.resolve({ until: null })),
    [ended, s.org, tick, shop?.version, s.ctx])
  const until = ended ? overtime.data?.until ?? null : null

  if (L.state === 'trial') {
    const n = daysLeft(s.m.trial_ends_at)
    if (n !== null && n <= WARN_DAYS) bars.push({ key: 'lic', tone: 'warn', text: t('local.bar_trial', { n: Math.max(0, n) }), tab: 'licence' })
  } else if (L.state === 'ok') {
    const n = L.kind === 'monthly' || L.kind === 'yearly' ? daysLeft(L.until) : null
    if (n !== null && n <= WARN_DAYS) bars.push({ key: 'lic', tone: 'warn', text: t('local.bar_paid', { n: Math.max(0, n), date: date(lastDay(L.until)) }), tab: 'licence' })
  } else if (L.state === 'grace') {
    bars.push({ key: 'lic', tone: 'warn', text: t('local.bar_grace', { n: Math.max(0, (daysLeft(L.until) ?? 0) + L.grace_days) }), tab: 'licence' })
  } else if (until) {
    bars.push({ key: 'lic', tone: 'warn', text: L.state === 'trial_ended' ? t('local.bar_overtime_trial', { date: date(until, true) }) : t('local.bar_overtime', { date: date(until, true) }), tab: 'licence' })
  } else {
    bars.push({ key: 'lic', tone: 'bad', text: t(`local.bar_${L.state}`), tab: 'licence' })
  }
  // Practice over a real shop: nothing done here reaches it.
  if (s.mode === 'demo' && rt.practice) bars.push({ key: 'practice', tone: 'warn', text: t('local.practice_bar'), action: { label: t('local.practice_leave'), run: rt.practice } })
  const hold = shop?.hold
  if (hold) bars.push({ key: 'hold', tone: 'bad', text: t(`local.hold_${hold}`), tab: hold === 'clock' ? undefined : 'licence' })

  if (shop?.org) {
    const last = shop.summary?.last_backup?.at ?? null
    const since = last ?? recall(SINCE_KEY)
    if (since && Date.now() - Date.parse(since) > BACKUP_DAYS * DAY) {
      bars.push({ key: 'backup', tone: 'warn', text: last ? t('local.bar_backup', { date: date(last) }) : t('local.bar_backup_never'), tab: 'backup' })
    }
  }
  if (rt.update) bars.push({ key: 'update', tone: 'brand', text: t('local.update_ready'), action: { label: t('local.update_reload'), run: rt.update } })

  if (bars.length === 0) return null
  const manage = s.can('org.manage')
  const open = (tab: 'licence' | 'backup') => { settingsTab.next = tab; s.go('settings') }
  return (
    <div className="no-print">
      {bars.map((b) => {
        const go = b.action?.run ?? (b.tab && manage ? () => open(b.tab!) : null)
        const label = b.action?.label ?? (b.tab && manage ? t(b.tab === 'backup' ? 'local.bar_open_backup' : 'local.bar_open_licence') : null)
        return (
          <div key={b.key} role="status" className={`flex flex-wrap items-center justify-center gap-x-3 gap-y-1 border-b px-4 py-1.5 text-center text-[12.5px] font-semibold ${BAR[b.tone]}`}>
            <span>{b.text}</span>
            {go && label && <button type="button" onClick={go} className="font-extrabold underline underline-offset-2">{label}</button>}
          </div>
        )
      })}
    </div>
  )
}

/** A small mark when the network is away, and the browser's offer to install the program. */
function NetAndInstall() {
  const { t } = useI18n()
  const rt = useRuntime()
  if (rt.online && !rt.install) return null
  return (
    <div className="flex flex-wrap items-center gap-2">
      {!rt.online && <Badge tone="warn"><WifiOff className="h-3 w-3" />{t('local.offline')}</Badge>}
      {rt.install && (
        <button type="button" className="inline-flex items-center gap-1.5 rounded-btn px-2 py-1 text-[12.5px] font-bold text-brand hover:bg-brand-tint"
          onClick={() => { const p = runtime.install; setRuntime({ install: null }); void p?.prompt() }}>
          <Download className="h-4 w-4" />{t('local.install')}
        </button>
      )}
    </div>
  )
}
