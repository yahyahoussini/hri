// Small pieces every back-office screen shares: who is signed in, badges for states,
// a confirm-with-reason box, a tab bar that scrolls on a phone.
import { createContext, useContext, useState, type ReactNode } from 'react'
import { useI18n } from '../../../src/lib/i18n'
import { Badge, Button, cx, Field, Modal, useAction } from '../../../src/ui/kit'

export type Page = 'today' | 'watch' | 'clients' | 'client' | 'licences' | 'money' | 'backups' | 'analytics' | 'access' | 'journal' | 'safety' | 'setup'

export interface Me {
  id: string; name: string; email: string; role: 'owner' | 'sales' | 'support'; rights: string[]
  auto_lock_minutes: number; has_key: boolean; demo_key: boolean; demo_loaded: boolean
  seller: { name: string | null; phone: string | null; whatsapp: string | null; email: string | null }
  export_due: boolean; last_export_at: string | null
  shop_url: string | null
  biz: { name: string | null; ice: string | null; address: string | null; phone: string | null }
  biz_own: { name: string | null; ice: string | null; address: string | null; phone: string | null }
  sign_idle_minutes: number; due_days: number; trial_warn_days: number; backup_days: number
  templates: Partial<Record<string, Partial<Record<'fr' | 'ar' | 'en', string>>>>
}

export interface Session {
  me: Me
  can: (right: string) => boolean
  /** Calls an API function as the signed-in account. */
  api: <T = any>(fn: string, args?: Record<string, unknown>) => Promise<T>
  refresh: () => Promise<void>
  lock: () => void
  page: Page
  param: string | null
  go: (page: Page, param?: string | null) => void
}

export const SessionCtx = createContext<Session | null>(null)
export function useBo(): Session {
  const s = useContext(SessionCtx)
  if (!s) throw new Error('No one is signed in')
  return s
}

export const STATES = ['trial', 'trial_ended', 'active', 'grace', 'ended', 'stopped', 'lost'] as const
export const KINDS = ['trial', 'monthly', 'yearly', 'lifetime'] as const
export const METHODS = ['cash', 'transfer', 'cheque', 'card', 'other'] as const
export const TODOS = ['collect', 'call', 'renew', 'convert', 'make_code', 'send_code', 'ask_backup'] as const
export const STOP_REASONS = ['unpaid', 'moved', 'mistake', 'ended', 'other'] as const

const STATE_TONE: Record<string, 'ok' | 'warn' | 'bad' | 'brand' | 'neutral'> = {
  trial: 'brand', trial_ended: 'warn', active: 'ok', grace: 'warn', ended: 'bad', stopped: 'bad', lost: 'neutral',
}
export function StateBadge({ state }: { state: string }) {
  const { t } = useI18n()
  return <Badge tone={STATE_TONE[state] ?? 'neutral'}>{t(`bo.state.${state}`)}</Badge>
}

const TODO_TONE: Record<string, 'ok' | 'warn' | 'bad' | 'brand' | 'neutral'> = {
  collect: 'bad', call: 'warn', renew: 'warn', convert: 'brand', make_code: 'brand', send_code: 'brand', ask_backup: 'neutral',
}
export function TodoBadge({ todo }: { todo: string | null | undefined }) {
  const { t } = useI18n()
  if (!todo) return null
  return <Badge tone={TODO_TONE[todo] ?? 'neutral'}>{t(`bo.todo.${todo}`)}</Badge>
}

const LIC_TONE: Record<string, 'ok' | 'warn' | 'bad' | 'brand' | 'neutral'> = { live: 'ok', replaced: 'neutral', over: 'neutral', stopped: 'bad' }
export function LicenceBadge({ status }: { status: string }) {
  const { t } = useI18n()
  return <Badge tone={LIC_TONE[status] ?? 'neutral'}>{t(`bo.lic.status_${status}`)}</Badge>
}

/** "Mensuel · jusqu'au 01/02/2027" */
export function ContractLine({ c }: { c: Row }) {
  const { t, date } = useI18n()
  return (
    <span>
      {t(`bo.kind.${c.kind}`)}
      {c.paid_until && <span className="text-mute"> · {t('bo.common.until', { date: date(c.paid_until) })}</span>}
    </span>
  )
}

export function sizeText(bytes: number, t: (k: string, v?: Record<string, string | number>) => string): string {
  return bytes >= 1_048_576 ? t('bo.common.size_mb', { n: (bytes / 1_048_576).toFixed(1) }) : t('bo.common.size_kb', { n: Math.max(1, Math.round(bytes / 1024)) })
}

/** Tabs that scroll sideways on a narrow screen. */
export function Tabs<V extends string>({ value, onChange, options }: { value: V; onChange: (v: V) => void; options: Array<{ value: V; label: ReactNode; count?: number }> }) {
  return (
    <div className="no-scrollbar -mx-1 mb-4 flex gap-1 overflow-x-auto px-1" role="tablist">
      {options.map((o) => (
        <button key={o.value} type="button" role="tab" aria-selected={o.value === value} onClick={() => onChange(o.value)}
          className={cx('whitespace-nowrap rounded-btn px-3 py-2 text-[13.5px] font-bold transition',
            o.value === value ? 'bg-brand text-white' : 'bg-white text-body border border-line hover:text-ink')}>
          {o.label}
          {o.count !== undefined && o.count > 0 && <span className={cx('num ms-1.5 rounded-full px-1.5 text-[11px]', o.value === value ? 'bg-white/20' : 'bg-panel')}>{o.count}</span>}
        </button>
      ))}
    </div>
  )
}

/** Asks "are you sure", with a reason when one is needed, then runs the action. */
export function ConfirmBox({ title, text, reason, reasonLabel, okLabel, danger, onClose, onOk }: {
  title: string; text?: ReactNode; reason?: boolean; reasonLabel?: string; okLabel: string; danger?: boolean
  onClose: () => void; onOk: (reason: string) => Promise<unknown>
}) {
  const { t } = useI18n()
  const act = useAction()
  const [why, setWhy] = useState('')
  const go = () => act.run(async () => { await onOk(why.trim()); onClose() })
  return (
    <Modal title={title} onClose={onClose} footer={
      <>
        <Button variant="ghost" onClick={onClose}>{t('bo.common.cancel')}</Button>
        <Button variant={danger ? 'danger' : 'primary'} busy={act.busy} disabled={reason && why.trim().length < 2} onClick={go}>{okLabel}</Button>
      </>
    }>
      <div className="space-y-3">
        {text && <div className="text-[14px] text-body">{text}</div>}
        {reason && (
          <Field label={reasonLabel ?? t('bo.common.reason')}>
            <input className="input" value={why} onChange={(e) => setWhy(e.target.value)} autoFocus />
          </Field>
        )}
      </div>
    </Modal>
  )
}

/** A label and its value on one line, for files and summaries. */
export function Line({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 border-t border-line py-2 first:border-t-0">
      <span className="shrink-0 text-[13px] text-mute">{label}</span>
      <span className="min-w-0 break-words text-end text-[14px] font-semibold text-ink">{children}</span>
    </div>
  )
}

export function SectionTitle({ children, right }: { children: ReactNode; right?: ReactNode }) {
  return (
    <div className="mb-2 flex items-center justify-between gap-3">
      <h2 className="text-[15px] font-extrabold text-ink">{children}</h2>
      {right}
    </div>
  )
}

export function PassInput({ value, onChange, autoFocus, name }: { value: string; onChange: (v: string) => void; autoFocus?: boolean; name?: string }) {
  return <input className="input" type="password" autoComplete="off" name={name} value={value} autoFocus={autoFocus} onChange={(e) => onChange(e.target.value)} />
}

/** Which right opens which page. */
export const PAGE_RIGHT: Record<Page, string> = {
  today: 'clients.read', watch: 'clients.read', clients: 'clients.read', client: 'clients.read', licences: 'licences', money: 'money',
  backups: 'backups.read', analytics: 'analytics', access: 'accounts', journal: 'journal', safety: 'settings', setup: 'settings',
}

export const PARTS = ['credit', 'stock', 'purchases', 'charges', 'staff', 'reports', 'backup'] as const

/** A list row, as the database sends it. */
export type Row = Record<string, any>
