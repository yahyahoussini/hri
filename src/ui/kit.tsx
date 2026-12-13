// The small set of building blocks every screen is made of.
// Look: deep blue on white, black ink, lavender tints, 14px cards, 10px buttons.
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from 'react'
import { ArrowRight, Check, LoaderCircle, TriangleAlert, X } from 'lucide-react'
import { HriError } from '../lib/api'
import { useI18n, type T } from '../lib/i18n'

export const cx = (...parts: Array<string | false | null | undefined>) => parts.filter(Boolean).join(' ')

// ───────── Buttons ─────────
type Variant = 'primary' | 'secondary' | 'soft' | 'ghost' | 'danger'
const VARIANT: Record<Variant, string> = {
  primary: 'bg-brand text-white hover:bg-brand-dark shadow-[0_6px_16px_-8px_rgba(26,27,191,.7)]',
  secondary: 'bg-white text-ink border-2 border-ink hover:bg-panel',
  soft: 'bg-brand-tint text-brand hover:bg-brand-lav/60',
  ghost: 'text-body hover:bg-panel',
  danger: 'bg-bad text-white hover:brightness-95',
}
interface BtnProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant
  size?: 'sm' | 'md' | 'lg'
  arrow?: boolean
  busy?: boolean
  icon?: ReactNode
}
export function Button({ variant = 'primary', size = 'md', arrow, busy, icon, className, children, disabled, ...rest }: BtnProps) {
  return (
    <button
      {...rest}
      disabled={disabled || busy}
      className={cx(
        'inline-flex items-center justify-center gap-2 rounded-btn font-bold transition active:translate-y-px disabled:cursor-not-allowed disabled:opacity-50',
        size === 'sm' && 'px-3 py-1.5 text-[13px]', size === 'md' && 'px-4 py-2.5 text-[14px]', size === 'lg' && 'px-5 py-3.5 text-[16px]',
        VARIANT[variant], className)}
    >
      {busy ? <LoaderCircle className="h-4 w-4 animate-spin" /> : icon}
      {children}
      {arrow && !busy && <ArrowRight className="h-4 w-4 rtl:rotate-180" />}
    </button>
  )
}

// ───────── Surfaces ─────────
export function Card({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cx('rounded-card border border-line bg-white shadow-card', className)}>{children}</div>
}

/** A card dressed as a small window, as on brandhub.ma. */
export function WindowCard({ title, right, className, children }: { title: ReactNode; right?: ReactNode; className?: string; children: ReactNode }) {
  return (
    <Card className={cx('overflow-hidden', className)}>
      <div className="flex items-center gap-3 border-b border-line bg-panel/70 px-4 py-2.5">
        <span className="flex gap-1.5" aria-hidden>
          <i className="h-2.5 w-2.5 rounded-full bg-line" /><i className="h-2.5 w-2.5 rounded-full bg-line" /><i className="h-2.5 w-2.5 rounded-full bg-brand-lav" />
        </span>
        <span className="min-w-0 flex-1 truncate text-[13px] font-bold text-ink">{title}</span>
        {right}
      </div>
      {children}
    </Card>
  )
}

export function Kicker({ children }: { children: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-2 rounded-full border border-line bg-white px-3 py-1 text-[11px] font-bold uppercase tracking-[.14em] text-ink">
      <i className="h-1.5 w-1.5 rounded-full bg-brand" />{children}
    </span>
  )
}

type Tone = 'brand' | 'ok' | 'warn' | 'bad' | 'neutral'
const TONE: Record<Tone, string> = {
  brand: 'bg-brand-tint text-brand', ok: 'bg-ok-tint text-ok', warn: 'bg-warn-tint text-warn', bad: 'bg-bad-tint text-bad', neutral: 'bg-panel text-body',
}
export function Badge({ tone = 'neutral', children, className }: { tone?: Tone; children: ReactNode; className?: string }) {
  return <span className={cx('inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-0.5 text-[12px] font-semibold', TONE[tone], className)}>{children}</span>
}

/** A screen's title. `help` is the screen's help button (ui/Help.tsx), shown beside the title. */
export function PageHead({ kicker, title, sub, actions, help }: { kicker?: ReactNode; title: ReactNode; sub?: ReactNode; actions?: ReactNode; help?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0 max-w-full">
        {kicker && <div className="mb-2"><Kicker>{kicker}</Kicker></div>}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <h1 className="text-[26px] font-extrabold leading-tight tracking-tight text-ink sm:text-[30px]">{title}</h1>
          {help}
        </div>
        {sub && <p className="mt-1 max-w-2xl text-[14px] text-body">{sub}</p>}
      </div>
      {actions && <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">{actions}</div>}
    </div>
  )
}

export function Stat({ label, value, sub, tone, locked }: { label: ReactNode; value: ReactNode; sub?: ReactNode; tone?: 'brand'; locked?: boolean }) {
  const brand = tone === 'brand'
  return (
    // Not a Card: the blue one must not carry Card's white ground, which wins over it in the built CSS.
    <div className={cx('rounded-card border p-4', brand ? 'border-brand bg-brand text-white shadow-[0_18px_40px_-20px_rgba(26,27,191,.8)]' : 'border-line bg-white shadow-card')}>
      <div className={cx('text-[11px] font-bold uppercase tracking-wider', brand ? 'text-white/75' : 'text-mute')}>{label}</div>
      <div className={cx('num mt-1.5 text-[24px] font-extrabold leading-none tracking-tight', locked && 'text-mute')}>{value}</div>
      {sub && <div className={cx('mt-2 text-[12.5px]', brand ? 'text-white/80' : 'text-body')}>{sub}</div>}
    </div>
  )
}

export function Empty({ icon, title, sub, action }: { icon?: ReactNode; title: ReactNode; sub?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 px-6 py-12 text-center">
      {icon && <div className="mb-1 flex h-12 w-12 items-center justify-center rounded-card border-2 border-brand text-brand">{icon}</div>}
      <div className="text-[16px] font-bold text-ink">{title}</div>
      {sub && <div className="max-w-sm text-[14px] text-body">{sub}</div>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  )
}

export function Spinner({ label }: { label?: ReactNode }) {
  return <div className="flex items-center justify-center gap-2 py-10 text-[14px] text-body"><LoaderCircle className="h-5 w-5 animate-spin text-brand" />{label}</div>
}

// ───────── Forms ─────────
export function Field({ label, hint, children, className }: { label: ReactNode; hint?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <label className={cx('block', className)}>
      <span className="mb-1 block text-[12.5px] font-bold text-ink">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-[12px] text-mute">{hint}</span>}
    </label>
  )
}

/**
 * Brings the selected tab of a row that is wider than its box into view, by scrolling the box
 * only (scrollIntoView would also move the page). Works left to right and right to left.
 */
export function revealSelected(box: HTMLElement | null) {
  const el = box?.querySelector<HTMLElement>('[aria-selected="true"]')
  if (!box || !el || box.scrollWidth <= box.clientWidth) return
  const b = box.getBoundingClientRect(), e = el.getBoundingClientRect()
  if (e.left < b.left) box.scrollLeft -= b.left - e.left + 8
  else if (e.right > b.right) box.scrollLeft += e.right - b.right + 8
}

/** Tabs. When they do not fit (a phone), the row scrolls sideways inside its own box, never the page. */
export function Seg<V extends string>({ value, onChange, options, className }: { value: V; onChange: (v: V) => void; options: Array<{ value: V; label: ReactNode }>; className?: string }) {
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => { revealSelected(box.current) }, [value, options.length])
  return (
    <div ref={box} className={cx('inline-flex max-w-full overflow-x-auto overscroll-x-contain rounded-btn border border-line bg-panel p-1 [scrollbar-width:thin]', className)} role="tablist">
      {options.map((o) => (
        <button key={o.value} type="button" role="tab" aria-selected={o.value === value} onClick={() => onChange(o.value)}
          className={cx('shrink-0 whitespace-nowrap rounded-[7px] px-3 py-1.5 text-[13px] font-bold transition', o.value === value ? 'bg-white text-brand shadow-sm' : 'text-body hover:text-ink')}>
          {o.label}
        </button>
      ))}
    </div>
  )
}

/** A table that is wider than a phone scrolls sideways inside this box, never the page. */
export function TableBox({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cx('max-w-full overflow-x-auto overscroll-x-contain', className)}>{children}</div>
}

export function Toggle({ on, onChange, disabled, label }: { on: boolean; onChange?: (v: boolean) => void; disabled?: boolean; label?: string }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled} onClick={() => onChange?.(!on)}
      className={cx('relative h-6 w-11 shrink-0 rounded-full transition disabled:cursor-not-allowed', on ? 'bg-brand' : 'bg-line', disabled && 'opacity-60')}>
      <span className={cx('absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all', on ? 'start-[22px]' : 'start-0.5')} />
    </button>
  )
}

// ───────── Modal ─────────
/** A dialog. `help` is its help button (ui/Help.tsx), shown before the close button. */
export function Modal({ title, sub, onClose, children, footer, wide, help }: { title: ReactNode; sub?: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean; help?: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  return (
    <div className="no-print fixed inset-0 z-40 flex items-end justify-center bg-ink/45 p-0 sm:items-center sm:p-4" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div ref={ref} role="dialog" aria-modal className={cx('flex max-h-[94vh] w-full flex-col overflow-hidden rounded-t-[18px] bg-white shadow-pop sm:rounded-card', wide ? 'sm:max-w-3xl' : 'sm:max-w-lg')}>
        <div className="flex items-start gap-3 border-b border-line px-5 py-4">
          <div className="min-w-0 flex-1">
            <div className="text-[18px] font-extrabold tracking-tight text-ink">{title}</div>
            {sub && <div className="mt-0.5 text-[13px] text-body">{sub}</div>}
          </div>
          {help}
          <button type="button" onClick={onClose} className="rounded-btn p-1.5 text-body hover:bg-panel" aria-label="×"><X className="h-5 w-5" /></button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
        {footer && <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line bg-panel/50 px-5 py-3">{footer}</div>}
      </div>
    </div>
  )
}

/** A notice inside a form: why something is refused, or what to know before going on. */
export function Note({ tone = 'warn', children }: { tone?: 'warn' | 'bad' | 'brand' | 'ok'; children: ReactNode }) {
  return (
    <div className={cx('flex items-start gap-2 rounded-btn px-3 py-2.5 text-[13.5px] font-medium', TONE[tone])}>
      {tone === 'ok' ? <Check className="mt-0.5 h-4 w-4 shrink-0" /> : <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />}
      <div className="min-w-0">{children}</div>
    </div>
  )
}

// ───────── Number pad (PIN, cash) ─────────
export function NumPad({ onKey, dot }: { onKey: (k: string) => void; dot?: boolean }) {
  const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', dot ? '.' : '', '0', '⌫']
  return (
    <div className="grid grid-cols-3 gap-2" dir="ltr">
      {keys.map((k) => k === '' ? <span key="blank" /> : (
        <button key={k} type="button" onClick={() => onKey(k)}
          className="num rounded-btn border border-line bg-white py-3 text-[20px] font-bold text-ink transition hover:border-brand hover:bg-brand-tint active:translate-y-px">
          {k}
        </button>
      ))}
    </div>
  )
}

// ───────── Toasts ─────────
interface ToastItem { id: number; text: string; tone: 'ok' | 'bad' }
const ToastCtx = createContext<(text: string, tone?: 'ok' | 'bad') => void>(() => {})
export const useToast = () => useContext(ToastCtx)

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([])
  const push = useCallback((text: string, tone: 'ok' | 'bad' = 'ok') => {
    const id = Date.now() + Math.random()
    setItems((x) => [...x, { id, text, tone }])
    setTimeout(() => setItems((x) => x.filter((i) => i.id !== id)), tone === 'bad' ? 6000 : 3200)
  }, [])
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="no-print pointer-events-none fixed inset-x-0 bottom-20 z-50 flex flex-col items-center gap-2 px-4 lg:bottom-6" aria-live="polite">
        {items.map((i) => (
          <div key={i.id} className={cx('pointer-events-auto flex max-w-md items-center gap-2 rounded-btn px-4 py-3 text-[14px] font-semibold text-white shadow-pop', i.tone === 'ok' ? 'bg-ink' : 'bg-bad')}>
            {i.tone === 'ok' ? <Check className="h-4 w-4 shrink-0" /> : <TriangleAlert className="h-4 w-4 shrink-0" />}{i.text}
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  )
}

/** Turns a refusal from the back end into a sentence in the reader's language. */
export function errorText(e: unknown, t: T, tt: (k: string, f: string) => string): string {
  if (e instanceof HriError) {
    const d = e.detail ?? {}
    const vars: Record<string, string | number> = {}
    for (const [k, v] of Object.entries(d)) if (typeof v === 'string' || typeof v === 'number') vars[k] = v
    // A refusal's limit counts like a count: `err.x.one` (and `.two`, `.few`) is chosen by it.
    if (typeof vars.max === 'number' && vars.n === undefined && vars.count === undefined) vars.count = vars.max
    let s = t(`err.${e.code}`, vars)
    // The detail lacked a value the sentence names (an older refusal): its plain sentence, if it has one.
    if (/\{[a-z_]+\}/.test(s)) {
      const plain = t(`err.${e.code}.plain`, vars)
      if (plain !== `err.${e.code}.plain`) s = plain
    }
    return s === `err.${e.code}` ? tt('err.generic', 'Error') + ` (${e.code})` : s
  }
  return tt('err.generic', 'Error') + (e instanceof Error && e.message ? ` — ${e.message.slice(0, 140)}` : '')
}

/** Runs an action, shows a spinner state, and reports a refusal as a toast. */
export function useAction() {
  const toast = useToast()
  const { t, tt } = useI18n()
  const [busy, setBusy] = useState(false)
  const run = useCallback(async <R,>(fn: () => Promise<R>, okText?: string): Promise<R | undefined> => {
    setBusy(true)
    try {
      const r = await fn()
      if (okText) toast(okText)
      return r
    } catch (e) {
      if (!(e instanceof HriError && e.code === 'cancelled')) toast(errorText(e, t, tt), 'bad')
      return undefined
    } finally {
      setBusy(false)
    }
  }, [toast, t, tt])
  return { busy, run }
}

/** Loads data for a screen and lets it reload after a change. */
export function useLoad<R>(fn: () => Promise<R>, deps: unknown[]): { data: R | null; error: unknown; loading: boolean; reload: () => void } {
  const [state, setState] = useState<{ data: R | null; error: unknown; loading: boolean }>({ data: null, error: null, loading: true })
  const [tick, setTick] = useState(0)
  useEffect(() => {
    let alive = true
    setState((s) => ({ ...s, loading: true }))
    fn().then((data) => { if (alive) setState({ data, error: null, loading: false }) })
        .catch((error) => { if (alive) setState({ data: null, error, loading: false }) })
    return () => { alive = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick])
  return { ...state, reload: () => setTick((x) => x + 1) }
}

export function Refused({ error }: { error: unknown }) {
  const { t, tt } = useI18n()
  return <div className="p-4"><Note tone="bad">{errorText(error, t, tt)}</Note></div>
}
