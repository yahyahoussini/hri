// The owner's live view on their phone ("Ma boutique", lib/local/live.ts): today's figures as the main till last sent
// them, large and simple for a phone, with how old they are and a way to ask for fresh ones. In the demo, the demo
// shop's own figures for today, read straight from its database.
import type { ReactNode } from 'react'
import { AlertTriangle, Banknote, Boxes, Eye, Receipt, RefreshCw, Store, Users } from 'lucide-react'
import { useI18n } from '../lib/i18n'
import { LIVE_STALE, liveAge, type LiveData, type LiveKept } from '../lib/local/live'
import { Badge, Button, Card, cx, Note, Spinner } from '../ui/kit'

export interface LiveViewProps {
  kept: LiveKept | null
  /** This phone's clock. */
  now: number
  /** This phone's last exchange with the server failed: it has no internet. */
  offline?: boolean
  /** "Actualiser" was sent and nothing has come back yet. */
  asking?: boolean
  onRefresh?: () => void
  busy?: boolean
  note?: ReactNode
}

export function LiveView({ kept, now, offline, asking, onRefresh, busy, note }: LiveViewProps) {
  const { t, date, time } = useI18n()
  const d = kept?.data ?? null
  const age = d ? liveAge(d.at, now) : 0
  const when = d ? (age < 1 ? t('live.updated_now') : age < 60 ? t('live.updated_min', { n: age }) : t('live.updated_at', { date: date(d.at, true) })) : null
  const sameDay = d ? new Date(d.at).toDateString() === new Date(now).toDateString() : true
  const madeAt = d ? (sameDay ? time(d.at) : date(d.at, true)) : ''
  return (
    <div className="mx-auto max-w-xl space-y-3" data-testid="live-view">
      {note}
      <div className="flex items-center gap-2">
        <p className="min-w-0 flex-1 text-[13px] font-semibold text-body" data-testid="live-when">{when ?? ''}</p>
        {onRefresh && <Button size="sm" variant="secondary" busy={busy} icon={<RefreshCw className="h-4 w-4" />} onClick={onRefresh}>{t('live.refresh')}</Button>}
      </div>
      {asking && <Spinner label={t('live.asking')} />}
      {d && offline && <Note tone="warn">{t('live.phone_offline', { time: madeAt })}</Note>}
      {d && !offline && age * 60_000 >= LIVE_STALE && <Note tone="warn">{t('live.main_silent', { time: madeAt })}</Note>}
      {!d && <Note tone="brand">{t('live.none_yet')}</Note>}
      {d && <Figures d={d} />}
    </div>
  )
}

function Line({ label, value, tone, sub }: { label: ReactNode; value: ReactNode; tone?: 'warn' | 'bad' | 'ok'; sub?: ReactNode }) {
  return (
    <li className="flex items-baseline gap-3 py-2">
      <span className="min-w-0 flex-1 text-[14.5px] text-ink">{label}{sub && <span className="block text-[12.5px] text-mute">{sub}</span>}</span>
      <span className={cx('num whitespace-nowrap text-[16px] font-extrabold', tone === 'warn' ? 'text-warn' : tone === 'bad' ? 'text-bad' : tone === 'ok' ? 'text-ok' : 'text-ink')}>{value}</span>
    </li>
  )
}

function Title({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return <div className="flex items-center gap-2 text-[15px] font-extrabold text-ink"><span className="text-brand">{icon}</span>{children}</div>
}

function Figures({ d }: { d: LiveData }) {
  const { t, money, qty, time, nm } = useI18n()
  const methods: Array<[string, number]> = [
    [t('live.m_cash'), Number(d.by_method.cash ?? 0)],
    [t('live.m_card'), Number(d.by_method.card ?? 0)],
    [t('live.m_credit'), Number(d.credit.given ?? 0)],
    [t('live.m_cheque'), Number(d.by_method.cheque ?? 0)],
  ]
  if (Number(d.by_method.transfer ?? 0) > 0) methods.push([t('live.m_transfer'), Number(d.by_method.transfer)])
  const w = d.watch
  const watch: Array<[string, number, number | null]> = [
    [t('live.w_voided'), Number(w.voided?.count ?? 0), Number(w.voided?.total ?? 0)],
    [t('live.w_returns'), Number(w.returns?.count ?? 0), Number(w.returns?.total ?? 0)],
    [t('live.w_discounts'), Number(w.discounts?.tickets ?? 0), Number(w.discounts?.total ?? 0)],
    [t('live.w_prices_typed'), Number(w.prices_typed ?? 0), null],
    [t('live.w_prices_changed'), Number(w.prices_changed ?? 0), null],
  ]
  const event = (e: LiveData['watch']['events'][number]): string => {
    const v = { ticket: e.ticket ?? '—', name: e.name ?? '—' }
    switch (e.kind) {
      case 'voided': return t('live.e_voided', v)
      case 'returned': return t('live.e_returned', v)
      case 'price_typed': return t('live.e_price_typed', v)
      case 'discount': return t('live.e_discount', v)
      case 'price_changed': return t('live.e_price_changed', v)
      case 'prices_changed': return t('live.e_prices_changed', v)
      case 'cash_out': return t('live.e_cash_out')
      default: return t('live.e_difference')
    }
  }
  const out = Number(d.stock.out ?? 0), low = Number(d.stock.low ?? 0)
  return (
    <>
      <Card className="p-4">
        <div className="text-[13px] font-bold uppercase tracking-wide text-mute">{t('live.sales')}</div>
        <div className="num mt-1 text-[34px] font-extrabold leading-tight text-brand" data-testid="live-total">{money(Number(d.sales.total), true)}</div>
        <p className="mt-1 text-[14px] text-body">{t('live.tickets', { n: Number(d.sales.tickets) })} · {t('live.avg', { amount: money(Number(d.sales.avg), true) })}</p>
        {d.margin !== null && d.margin !== undefined && (
          <div className="mt-3 flex items-baseline gap-2 border-t border-line pt-3" data-testid="live-margin">
            <span className="flex-1 text-[14px] font-semibold text-ink">{t('live.margin')}</span>
            <span className="num text-[20px] font-extrabold text-ok">{money(Number(d.margin), true)}</span>
          </div>
        )}
      </Card>

      <Card className="p-4">
        <Title icon={<Banknote className="h-5 w-5" />}>{t('live.by_method')}</Title>
        <ul className="mt-1 divide-y divide-line">{methods.map(([k, v]) => <Line key={k} label={k} value={money(v, true)} />)}</ul>
      </Card>

      <Card className="p-4">
        <Title icon={<Store className="h-5 w-5" />}>{t('live.tills')}</Title>
        <ul className="mt-2 space-y-2" data-testid="live-tills">
          {d.tills.map((r) => (
            <li key={r.code} className="rounded-btn bg-panel p-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[15px] font-extrabold text-ink">{r.name}</span>
                <Badge tone={r.open ? 'ok' : 'neutral'}>{t(r.open ? 'live.till_open' : 'live.till_closed')}</Badge>
              </div>
              <p className="mt-1 text-[13.5px] text-body">
                {t('live.till_sales', { amount: money(Number(r.total), true) })} · {t('live.tickets', { n: Number(r.tickets) })}
              </p>
              {r.open && r.opened_at && <p className="text-[12.5px] text-mute">{t('live.till_since', { time: time(r.opened_at), name: r.cashier ?? '—' })}</p>}
              {!r.open && r.closed_at && <p className="text-[12.5px] text-mute">{t('live.till_closed_at', { time: time(r.closed_at) })}</p>}
              {r.expected_cash !== null && r.expected_cash !== undefined && (
                <div className="mt-2 flex items-baseline gap-2">
                  <span className="flex-1 text-[13.5px] font-semibold text-ink">{t('live.expected')}</span>
                  <span className="num text-[17px] font-extrabold text-ink">{money(Number(r.expected_cash), true)}</span>
                </div>
              )}
            </li>
          ))}
        </ul>
      </Card>

      <Card className="p-4">
        <Title icon={<Users className="h-5 w-5" />}>{t('live.credit')}</Title>
        <ul className="mt-1 divide-y divide-line">
          <Line label={t('live.credit_given')} value={money(Number(d.credit.given), true)} />
          <Line label={t('live.credit_back')} value={money(Number(d.credit.collected), true)} tone="ok" />
          <Line label={t('live.credit_owed')} value={money(Number(d.credit.owed), true)} />
        </ul>
      </Card>

      <Card className="p-4">
        <Title icon={<Eye className="h-5 w-5" />}>{t('live.watch')}</Title>
        <ul className="mt-1 divide-y divide-line" data-testid="live-watch">
          {watch.map(([k, n, total]) => (
            <Line key={k} label={k} tone={n > 0 ? 'warn' : undefined}
              value={<>{n}{total !== null && n > 0 && <span className="ms-2 text-[13px] font-semibold">{money(total, true)}</span>}</>} />
          ))}
        </ul>
        {w.events.length > 0 ? (
          <ul className="mt-2 space-y-1.5 border-t border-line pt-2">
            {w.events.map((e, i) => (
              <li key={i} className="flex items-start gap-2 text-[13.5px] text-ink">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warn" />
                <span className="min-w-0 flex-1">
                  <span className="num me-1.5 text-mute">{time(e.at)}</span>{event(e)}
                  {e.note && <span className="text-body"> · {e.note}</span>}
                  {e.who && <span className="text-mute"> · {t('live.by', { name: e.who })}</span>}
                </span>
                {e.amount !== null && <span className="num font-bold">{money(Number(e.amount), true)}</span>}
              </li>
            ))}
          </ul>
        ) : watch.every(([, n]) => n === 0) && <p className="mt-1 text-[13.5px] text-body">{t('live.nothing_to_watch')}</p>}
      </Card>

      <Card className="p-4">
        <Title icon={<Receipt className="h-5 w-5" />}>{t('live.last')}</Title>
        {d.last.length === 0 ? <p className="mt-2 text-[13.5px] text-body">{t('live.no_tickets')}</p> : (
          <ul className="mt-1 divide-y divide-line" data-testid="live-last">
            {d.last.map((x) => (
              <li key={`${x.till}:${x.ticket}`} className="flex items-center gap-2 py-2 text-[14px]">
                <span className="num w-12 shrink-0 text-mute">{time(x.at)}</span>
                <span className="min-w-0 flex-1 text-ink">
                  <span className="font-semibold">{x.till}</span> · {x.cashier}
                  {x.voided && <Badge tone="bad" className="ms-1.5">{t('live.voided')}</Badge>}
                  {x.credit && !x.voided && <Badge tone="warn" className="ms-1.5">{t('live.on_credit')}</Badge>}
                </span>
                <span className={cx('num font-extrabold', x.voided ? 'text-mute line-through' : 'text-ink')}>{money(Number(x.total), true)}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card className="p-4">
        <Title icon={<Boxes className="h-5 w-5" />}>{t('live.stock')}</Title>
        {out + low === 0 ? <p className="mt-2 text-[13.5px] text-body">{t('live.stock_ok')}</p> : (
          <>
            <p className="mt-2 text-[14px] font-semibold">
              <span className={out > 0 ? 'text-bad' : 'text-body'}>{t('live.stock_out', { n: out })}</span>
              <span className="text-mute"> · </span>
              <span className={low > 0 ? 'text-warn' : 'text-body'}>{t('live.stock_low', { n: low })}</span>
            </p>
            <ul className="mt-1 divide-y divide-line">
              {d.stock.alerts.map((a) => (
                <Line key={a.name} label={nm(a)} value={qty(Number(a.total), a.unit)} tone={Number(a.total) <= 0 ? 'bad' : 'warn'} />
              ))}
            </ul>
          </>
        )}
      </Card>
    </>
  )
}
