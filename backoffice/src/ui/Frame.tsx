// The frame around every screen: a dark side menu on a computer, a top bar and a drawer on a phone,
// and the warnings that must stay in view (demonstration key, no key yet, safety copy too old).
import { useEffect, useState, type ReactNode } from 'react'
import { Settings, Activity, BarChart3, BookText, CalendarCheck, DatabaseBackup, KeyRound, Lock, Menu, ShieldCheck, Users, Wallet, X, type LucideIcon } from 'lucide-react'
import { useI18n } from '../../../src/lib/i18n'
import type { Lang } from '../../../src/lib/types'
import { cx } from '../../../src/ui/kit'
import { forgetKey, keyIsOpen, watchKey } from '../lib/signing'
import { PAGE_RIGHT, useBo, type Page } from './bits'
import { MyPassphrase } from '../screens/Access'

const NAV: Array<{ id: Page; icon: LucideIcon }> = [
  { id: 'today', icon: CalendarCheck },
  { id: 'watch', icon: Activity },
  { id: 'clients', icon: Users },
  { id: 'licences', icon: KeyRound },
  { id: 'money', icon: Wallet },
  { id: 'backups', icon: DatabaseBackup },
  { id: 'analytics', icon: BarChart3 },
  { id: 'access', icon: ShieldCheck },
  { id: 'journal', icon: BookText },
  { id: 'setup', icon: Settings },
  { id: 'safety', icon: Lock },
]

export function Wordmark({ light }: { light?: boolean }) {
  const { t } = useI18n()
  return (
    <span className="inline-flex flex-col leading-none" dir="ltr">
      <span className={cx('text-[22px] font-extrabold tracking-tight', light ? 'text-white' : 'text-ink')}>H<span className="text-brand-lav">RI</span></span>
      <span className={cx('mt-1 text-[10.5px] font-bold uppercase tracking-[.14em]', light ? 'text-white/60' : 'text-mute')}>{t('bo.app.name')}</span>
    </span>
  )
}

export function LangSwitch({ dark }: { dark?: boolean }) {
  const { lang, setLang } = useI18n()
  const opts: Array<[Lang, string]> = [['fr', 'FR'], ['ar', 'ع'], ['en', 'EN']]
  return (
    <div className={cx('inline-flex rounded-full border p-0.5', dark ? 'border-white/20' : 'border-line')} dir="ltr">
      {opts.map(([l, label]) => (
        <button key={l} type="button" onClick={() => setLang(l)} aria-pressed={lang === l}
          className={cx('min-w-[34px] rounded-full px-2 py-1 text-[12px] font-bold transition',
            lang === l ? 'bg-brand text-white' : dark ? 'text-white/70 hover:text-white' : 'text-body hover:text-ink')}>
          {label}
        </button>
      ))}
    </div>
  )
}

function Menu_({ current, onPick }: { current: Page; onPick: () => void }) {
  const { t } = useI18n()
  const s = useBo()
  const items = NAV.filter((n) => s.can(PAGE_RIGHT[n.id]))
  const active = current === 'client' ? 'clients' : current
  return (
    <nav className="flex-1 space-y-0.5 overflow-y-auto px-3 pb-2">
      {items.map((n) => (
        <button key={n.id} type="button" onClick={() => { s.go(n.id); onPick() }}
          className={cx('flex w-full items-center gap-3 rounded-btn px-3 py-2.5 text-start text-[14px] font-bold transition',
            active === n.id ? 'bg-brand text-white' : 'text-white/75 hover:bg-white/10 hover:text-white')}>
          <n.icon className="h-[18px] w-[18px] shrink-0" />{t(`bo.nav.${n.id}`)}
        </button>
      ))}
    </nav>
  )
}

function Who({ onPass }: { onPass: () => void }) {
  const { t } = useI18n()
  const s = useBo()
  return (
    <div className="space-y-3 border-t border-white/10 p-3">
      <div className="flex items-center gap-2.5">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white/10 text-[13px] font-extrabold text-white">
          {s.me.name.split(' ').map((w) => w[0]).slice(0, 2).join('')}
        </div>
        <div className="min-w-0 flex-1">
          <div className="truncate text-[13.5px] font-bold text-white">{s.me.name}</div>
          <div className="truncate text-[12px] text-white/60">{t(`bo.role.${s.me.role}`)}</div>
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <LangSwitch dark />
        <div className="flex gap-1">
          <button type="button" onClick={onPass} className="rounded-btn px-2 py-1.5 text-[12.5px] font-bold text-white/75 hover:bg-white/10 hover:text-white">{t('bo.nav.my_pass')}</button>
          <button type="button" onClick={s.lock} className="inline-flex items-center gap-1.5 rounded-btn px-2 py-1.5 text-[12.5px] font-bold text-white/75 hover:bg-white/10 hover:text-white">
            <Lock className="h-4 w-4" />{t('bo.nav.lock')}
          </button>
        </div>
      </div>
    </div>
  )
}

/** While the signing key is open: a line that says so, and the button that closes it at once. */
function KeyOpen() {
  const { t } = useI18n()
  const s = useBo()
  const [open, setOpen] = useState(keyIsOpen)
  useEffect(() => {
    const stop = watchKey(() => setOpen(keyIsOpen()))
    const timer = setInterval(() => setOpen(keyIsOpen()), 15_000)
    return () => { stop(); clearInterval(timer) }
  }, [])
  if (!open) return null
  return (
    <div className="no-print flex flex-wrap items-center justify-center gap-2 border-b border-ok/30 bg-ok-tint px-4 py-1.5 text-[13px] font-semibold text-ok">
      {t('bo.key.open_now', { n: s.me.sign_idle_minutes })}
      <button type="button" className="inline-flex items-center gap-1 rounded-btn px-2 py-0.5 font-bold underline" onClick={forgetKey}>
        <Lock className="h-3.5 w-3.5" />{t('bo.key.close_now')}
      </button>
    </div>
  )
}

export function Frame({ current, children }: { current: Page; children: ReactNode }) {
  const { t, date } = useI18n()
  const s = useBo()
  const [drawer, setDrawer] = useState(false)
  const [pass, setPass] = useState(false)
  return (
    <div className="min-h-screen lg:flex">
      <aside className="no-print sticky top-0 hidden h-screen w-[244px] shrink-0 flex-col bg-ink lg:flex">
        <div className="px-5 pb-4 pt-5"><Wordmark light /></div>
        <Menu_ current={current} onPick={() => undefined} />
        <Who onPass={() => setPass(true)} />
      </aside>

      <div className="min-w-0 flex-1">
        <header className="no-print sticky top-0 z-20 flex items-center gap-2 bg-ink px-4 py-2.5 lg:hidden">
          <button type="button" onClick={() => setDrawer(true)} className="rounded-btn p-2 text-white hover:bg-white/10" aria-label={t('bo.nav.menu')}><Menu className="h-5 w-5" /></button>
          <Wordmark light />
          <div className="min-w-0 flex-1" />
          <button type="button" onClick={s.lock} className="rounded-btn p-2 text-white hover:bg-white/10" aria-label={t('bo.nav.lock')}><Lock className="h-4 w-4" /></button>
        </header>

        {s.me.demo_key && (
          <div className="no-print border-b border-warn/30 bg-warn-tint px-4 py-2 text-center text-[13px] font-bold text-warn">{t('bo.frame.demo_key')}</div>
        )}
        {!s.me.has_key && s.can('key') && (
          <div className="no-print border-b border-brand-lav bg-brand-tint px-4 py-2 text-center text-[13px] font-semibold text-brand">
            {t('bo.frame.no_key')}{' '}
            <button type="button" className="underline" onClick={() => s.go('safety')}>{t('bo.frame.no_key_go')}</button>
          </div>
        )}
        {s.me.export_due && (
          <div className="no-print border-b border-bad/30 bg-bad-tint px-4 py-2 text-center text-[13px] font-bold text-bad">
            {s.me.last_export_at ? t('bo.frame.export_old', { date: date(s.me.last_export_at) }) : t('bo.frame.export_never')}{' '}
            <button type="button" className="font-bold underline" onClick={() => s.go('safety')}>{t('bo.frame.export_go')}</button>
          </div>
        )}
        <KeyOpen />
        <main className="mx-auto max-w-[1300px] px-4 pb-16 pt-5 sm:px-6">{children}</main>
      </div>

      {drawer && (
        <div className="no-print fixed inset-0 z-40 flex lg:hidden">
          <div className="flex h-full w-[270px] max-w-[85vw] flex-col bg-ink">
            <div className="flex items-center justify-between px-5 pb-4 pt-5">
              <Wordmark light />
              <button type="button" onClick={() => setDrawer(false)} className="rounded-btn p-2 text-white hover:bg-white/10" aria-label={t('bo.common.close')}><X className="h-5 w-5" /></button>
            </div>
            <Menu_ current={current} onPick={() => setDrawer(false)} />
            <Who onPass={() => { setDrawer(false); setPass(true) }} />
          </div>
          <button type="button" className="flex-1 bg-ink/50" aria-label={t('bo.common.close')} onClick={() => setDrawer(false)} />
        </div>
      )}
      {pass && <MyPassphrase onClose={() => setPass(false)} />}
    </div>
  )
}
