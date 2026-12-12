// Supervision: the shops as they are right now. Who is linked to the server, what each one sold today,
// which computers ask to be linked, who has a payment waiting. It fills when the back office runs on the
// seller's server; in a browser-only back office it explains that, and nothing else.
// What comes from a shop is totals only: never its customers' names, never a ticket's lines.
import { useEffect, useState } from 'react'
import { Activity, Banknote, Check, Eye, Link2Off, Mail, MessageCircle, Send, X } from 'lucide-react'
import { HriError } from '../../../src/lib/api'
import { useI18n } from '../../../src/lib/i18n'
import { Badge, Button, Card, Empty, Field, Modal, Note, PageHead, Refused, Seg, Spinner, Stat, TableBox, Toggle, useAction, useLoad } from '../../../src/ui/kit'
import { isRemote, sendReportAgain, serverFacts, type ServerFacts } from '../lib/store'
import { ConfirmBox, Line, METHODS, SectionTitle, StateBadge, useBo, type Row } from '../ui/bits'

const num = (v: unknown): number => (typeof v === 'number' ? v : /^-?\d+(\.\d+)?$/.test(String(v ?? '')) ? Number(v) : 0)

/** "En ligne", "Vu il y a 12 min", "Non relié". */
function LinkState({ link }: { link: Row | null | undefined }) {
  const { t } = useI18n()
  if (!link) return <Badge tone="neutral">{t('bo.watch.not_linked')}</Badge>
  if (link.online) return <Badge tone="ok">{t('bo.watch.online_now')}</Badge>
  if (link.minutes === null || link.minutes === undefined) return <Badge tone="brand">{t('bo.watch.never_seen')}</Badge>
  const m = Number(link.minutes)
  const text = m < 90 ? t('bo.watch.seen_min', { n: m }) : m < 2880 ? t('bo.watch.seen_hours', { n: Math.round(m / 60) }) : t('bo.watch.seen_days', { n: Math.round(m / 1440) })
  return <Badge tone="warn">{text}</Badge>
}

const PAY_TONE: Record<string, 'ok' | 'warn' | 'bad' | 'brand' | 'neutral'> = { open: 'warn', paid: 'ok', cancelled: 'neutral', expired: 'neutral', failed: 'bad' }

/** What the server does by itself, in four plain lines. */
function ServerCard({ facts }: { facts: ServerFacts }) {
  const { t } = useI18n()
  const signs = facts.signs ? t('bo.watch.srv_signs_yes')
    : facts.key_problem === 'wrong_passphrase' ? t('bo.watch.srv_signs_wrong')
    : facts.key_problem === 'no_key' ? t('bo.watch.srv_signs_no_key') : t('bo.watch.srv_signs_no_passphrase')
  const pay = facts.pay ? (facts.pay_trial ? t('bo.watch.srv_pay_trial') : t('bo.watch.srv_pay_real', { name: facts.pay }))
    : facts.pay_wanted ? t('bo.watch.srv_pay_wanted', { name: facts.pay_wanted.toUpperCase() }) : t('bo.watch.srv_pay_none')
  return (
    <Card className="p-4">
      <SectionTitle>{t('bo.watch.srv_title')}</SectionTitle>
      <ul className="space-y-1.5 text-[13.5px] text-body">
        <li className={facts.signs ? '' : 'font-semibold text-warn'}>{signs}</li>
        <li className={facts.pay && !facts.pay_trial ? '' : 'font-semibold text-warn'}>{pay}</li>
        <li>{facts.mail ? t('bo.watch.srv_mail_yes') : t('bo.watch.srv_mail_no')}</li>
        <li>{facts.whatsapp ? t('bo.watch.srv_wa_yes') : t('bo.watch.srv_wa_no')}</li>
      </ul>
    </Card>
  )
}

type Opt = 'watch' | 'report_mail' | 'report_whatsapp' | 'pay_online' | 'auto_pay'

/**
 * One shop closely: its totals now, its last days, its reports, its computers, its payments, and what the
 * server does for this client alone: how it pays, and where its reports go.
 */
export function ShopWatch({ id, onClose, onChanged }: { id: string; onClose: () => void; onChanged: () => void }) {
  const { t, money, date } = useI18n()
  const s = useBo()
  const act = useAction()
  const load = useLoad(() => s.api<Row>('bo_shop_watch', { p_client: id }), [id])
  const [report, setReport] = useState<Row | null>(null)
  const [cut, setCut] = useState<Row | null>(null)
  const [ask, setAsk] = useState(false)
  const [periods, setPeriods] = useState(1)
  const [mark, setMark] = useState<Row | null>(null)
  const [method, setMethod] = useState<string>('cash')
  const [number, setNumber] = useState<string | null>(null)   // the WhatsApp number being typed, or null when the field is closed
  const [forget, setForget] = useState(false)
  const d = load.data
  const changed = () => { load.reload(); onChanged() }

  const option = (key: Opt, on: boolean) =>
    act.run(async () => { await s.api('bo_shop_options', { p_client: id, p_options: { [key]: on } }); changed() }, t('bo.watch.opt_saved'))
  const saveNumber = (v: string) =>
    act.run(async () => { await s.api('bo_shop_options', { p_client: id, p_options: { wa_number: v.trim() } }); setNumber(null); changed() }, t('bo.watch.opt_saved'))
  const again = (r: Row, channel: 'email' | 'whatsapp') => act.run(async () => {
    const a = await sendReportAgain(String(r.id), channel)
    load.reload()
    if (!a.sent) throw new HriError('bo_send_failed', { error: a.error ?? '' })
  }, t('bo.watch.again_sent'))
  const read = (r: Row) => act.run(async () => setReport(await s.api<Row>('bo_shop_report', { p_id: r.id })))
  const f: Row | null = d?.now?.figures ?? null
  const open: Row | undefined = (d?.pays ?? []).find((p: Row) => p.status === 'open')

  return (
    <Modal wide title={d?.shop_name ?? t('bo.watch.title')} sub={d ? t('bo.watch.shop_sub', { ref: d.ref }) : undefined} onClose={onClose}>
      {load.loading && !d ? <Spinner /> : load.error ? <Refused error={load.error} /> : d && (
        <div className="space-y-5">
          <section>
            <SectionTitle right={d.now && <span className="text-[12.5px] text-mute">{date(d.now.at, true)}</span>}>{t('bo.watch.now_title')}</SectionTitle>
            {!d.watch ? <Note tone="brand">{t('bo.watch.not_watched_note')}</Note> : !f ? <Note tone="brand">{t('bo.watch.no_now')}</Note> : (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <Stat tone="brand" label={t('bo.watch.fig_sales')} value={money(num(f.sales_total))} sub={t('bo.watch.tickets_n', { n: num(f.tickets) })} />
                <Stat label={t('bo.watch.fig_credit_given')} value={money(num(f.credit_given))} sub={`${t('bo.watch.fig_credit_collected')} ${money(num(f.credit_collected))}`} />
                <Stat label={t('bo.watch.fig_customers_owe')} value={money(num(f.customers_owe))} />
                <Stat label={t('bo.watch.fig_cash')} value={f.cash_open ? t('bo.watch.cash_open') : t('bo.watch.cash_closed')}
                  sub={t('bo.watch.fig_stock_v', { out: num(f.stock_out), low: num(f.stock_low) })} />
              </div>
            )}
            <p className="mt-2 text-[12.5px] text-mute">{t('bo.watch.privacy')}</p>
          </section>

          {d.watch && d.days.length > 0 && (
            <section>
              <SectionTitle>{t('bo.watch.days_title')}</SectionTitle>
              <TableBox>
                <table className="w-full min-w-[520px] text-[13.5px]">
                  <thead><tr className="border-b border-line text-[11.5px] uppercase tracking-wider text-mute">
                    <th className="py-2 text-start font-bold">{t('bo.watch.col_day')}</th>
                    <th className="py-2 text-end font-bold">{t('bo.watch.fig_sales')}</th>
                    <th className="py-2 text-end font-bold">{t('bo.watch.col_tickets')}</th>
                    <th className="py-2 text-end font-bold">{t('bo.watch.fig_credit_given')}</th>
                    <th className="py-2 text-end font-bold">{t('bo.watch.fig_credit_collected')}</th>
                  </tr></thead>
                  <tbody>
                    {d.days.map((x: Row) => (
                      <tr key={x.day} className="border-b border-line last:border-b-0">
                        <td className="py-2">{date(x.day)}</td>
                        <td className="num py-2 text-end font-bold">{money(num(x.figures.sales_total))}</td>
                        <td className="num py-2 text-end">{num(x.figures.tickets)}</td>
                        <td className="num py-2 text-end">{money(num(x.figures.credit_given))}</td>
                        <td className="num py-2 text-end">{money(num(x.figures.credit_collected))}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableBox>
            </section>
          )}

          <section>
            <SectionTitle>{t('bo.watch.reports_title')}</SectionTitle>
            {d.reports.length === 0 ? <p className="text-[13.5px] text-mute">{t('bo.watch.reports_none')}</p> : (
              <ul className="divide-y divide-line">
                {d.reports.map((r: Row) => (
                  <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-[13.5px]">
                    <Badge tone="brand">{t(`bo.watch.rep_${r.kind}`)}</Badge>
                    <span className="min-w-0 flex-1 font-semibold text-ink">{r.title || r.period}</span>
                    <span className="text-[12.5px] text-mute">
                      {r.mailed_at ? t('bo.watch.mailed_to', { to: r.mail_to ?? '' }) : r.mail_error ? t('bo.watch.mail_failed', { error: r.mail_error }) : t('bo.watch.not_mailed')}
                      {r.wa_at ? <> · {t('bo.watch.wa_sent_to')} <span dir="ltr">+{r.wa_to}</span></> : r.wa_error ? <> · {t('bo.watch.wa_failed', { error: r.wa_error })}</> : null}
                    </span>
                    <span className="flex flex-wrap gap-1">
                      <Button size="sm" variant="ghost" icon={<Eye className="h-4 w-4" />} onClick={() => read(r)}>{t('bo.watch.read')}</Button>
                      {s.can('clients.write') && (
                        <>
                          <Button size="sm" variant="ghost" busy={act.busy} icon={<Mail className="h-4 w-4" />} onClick={() => again(r, 'email')}>{t('bo.watch.again_email')}</Button>
                          <Button size="sm" variant="ghost" busy={act.busy} icon={<MessageCircle className="h-4 w-4" />} onClick={() => again(r, 'whatsapp')}>{t('bo.watch.again_whatsapp')}</Button>
                        </>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {d.pays !== null && (
            <section>
              <SectionTitle right={s.can('payments') && !open && (
                <Button size="sm" variant="ghost" icon={<Send className="h-4 w-4" />} onClick={() => setAsk(true)}>{t('bo.watch.pay_ask')}</Button>
              )}>{t('bo.watch.pay_title')}</SectionTitle>
              {!d.pay_online && <div className="mb-2"><Note tone="brand">{t('bo.watch.pay_by_hand_note')}</Note></div>}
              {d.saved_card && (
                <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1">
                  <p className="text-[13px] font-semibold text-ok">{t('bo.watch.saved_card')}</p>
                  {s.can('contract') && <Button size="sm" variant="ghost" onClick={() => setForget(true)}>{t('bo.watch.card_forget')}</Button>}
                </div>
              )}
              {d.pays.length === 0 ? <p className="text-[13.5px] text-mute">{t('bo.watch.pay_none')}</p> : (
                <ul className="divide-y divide-line">
                  {d.pays.map((p: Row) => (
                    <li key={p.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-[13.5px]">
                      <Badge tone={PAY_TONE[p.status] ?? 'neutral'}>{t(`bo.watch.pay_st_${p.status}`)}</Badge>
                      <span className="num font-bold text-ink">{money(num(p.amount))}</span>
                      <span className="min-w-0 flex-1 text-body">{t('bo.watch.pay_period', { from: date(p.from), until: date(p.until) })} · {t(`bo.watch.pay_by_${p.origin}`)}</span>
                      {p.status === 'open' && s.can('payments') && (
                        <span className="flex gap-1">
                          {s.can('contract') && <Button size="sm" icon={<Banknote className="h-4 w-4" />} onClick={() => { setMethod('cash'); setMark(p) }}>{t('bo.watch.pay_mark')}</Button>}
                          <Button size="sm" variant="ghost" busy={act.busy}
                            onClick={() => act.run(async () => { await s.api('bo_pay_cancel', { p_id: p.id }); changed() }, t('bo.watch.pay_cancelled'))}>{t('bo.watch.pay_cancel')}</Button>
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}

          <section>
            <SectionTitle>{t('bo.watch.links_title')}</SectionTitle>
            {d.links.length === 0 ? <p className="text-[13.5px] text-mute">{t('bo.watch.links_none')}</p> : (
              <ul className="divide-y divide-line">
                {d.links.map((k: Row) => (
                  <li key={k.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-[13.5px]">
                    <span className="font-mono text-[13px] font-bold text-ink" dir="ltr">{k.device}</span>
                    {k.revoked_at ? <Badge tone="neutral">{t('bo.watch.link_cut')}</Badge> : <LinkState link={k} />}
                    <span className="min-w-0 flex-1 text-[12.5px] text-mute">{k.app_version ? t('bo.watch.version', { v: k.app_version }) : ''}</span>
                    {!k.revoked_at && s.can('clients.write') && (
                      <Button size="sm" variant="ghost" icon={<Link2Off className="h-4 w-4" />} onClick={() => setCut(k)}>{t('bo.watch.link_revoke')}</Button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>

          {s.can('clients.write') && (
            <section>
              <SectionTitle>{t('bo.watch.opt_title')}</SectionTitle>
              <div className="space-y-3">
                {([
                  ['watch', d.watch, true], ['report_mail', d.report_mail, true], ['report_whatsapp', d.report_whatsapp, true],
                  ['pay_online', d.pay_online, s.can('contract')], ['auto_pay', d.auto_pay, s.can('contract')],
                ] as Array<[Opt, unknown, boolean]>).map(([key, on, may]) => (
                  <div key={key} className="flex items-start gap-3">
                    <Toggle on={!!on} disabled={!may || act.busy} label={t(`bo.watch.opt_${key}`)} onChange={(v) => option(key, v)} />
                    <div className="min-w-0 flex-1">
                      <div className="text-[14px] font-bold text-ink">{t(`bo.watch.opt_${key}`)}</div>
                      <div className="text-[12.5px] text-mute">{t(`bo.watch.opt_${key}_hint`)}</div>
                      {key === 'report_whatsapp' && (
                        <div className="mt-2 rounded-btn bg-panel px-3 py-2.5 text-[13px]">
                          {d.wa?.number
                            ? <p className="text-body">{t('bo.watch.wa_number_is')} <span className="num font-bold text-ink" dir="ltr">+{d.wa.number}</span> · {t(`bo.watch.wa_from_${d.wa.from}`)}</p>
                            : <p className="font-semibold text-warn">{t('bo.watch.wa_number_none')}</p>}
                          {number === null ? (
                            <div className="mt-2 flex flex-wrap gap-1">
                              <Button size="sm" variant="soft" onClick={() => setNumber(d.wa_number ? `+${d.wa_number}` : '')}>{t('bo.watch.wa_set')}</Button>
                              {d.wa_number && <Button size="sm" variant="ghost" busy={act.busy} onClick={() => saveNumber('')}>{t('bo.watch.wa_clear')}</Button>}
                            </div>
                          ) : (
                            <div className="mt-2 space-y-2">
                              <Field label={t('bo.watch.wa_field')} hint={t('bo.watch.wa_field_hint')}>
                                <input className="input num" dir="ltr" inputMode="tel" autoComplete="off" placeholder="+212 6 00 00 00 00" value={number} onChange={(e) => setNumber(e.target.value)} />
                              </Field>
                              <div className="flex flex-wrap gap-1">
                                <Button size="sm" busy={act.busy} disabled={number.replace(/\D/g, '').length < 8} onClick={() => saveNumber(number)}>{t('bo.common.save')}</Button>
                                <Button size="sm" variant="ghost" onClick={() => setNumber(null)}>{t('bo.common.cancel')}</Button>
                              </div>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>
      )}

      {report && (
        <Modal title={report.title || report.period} sub={date(report.received_at, true)} onClose={() => setReport(null)}>
          <pre className="whitespace-pre-wrap break-words font-sans text-[14px] leading-relaxed text-ink">{report.body}</pre>
        </Modal>
      )}
      {forget && (
        <ConfirmBox danger title={t('bo.watch.card_forget')} text={t('bo.watch.card_forget_text')} okLabel={t('bo.watch.card_forget')} onClose={() => setForget(false)}
          onOk={async () => { await s.api('bo_pay_forget_card', { p_client: id }); changed() }} />
      )}
      {cut && (
        <ConfirmBox danger title={t('bo.watch.link_revoke')} text={t('bo.watch.link_revoke_text')} okLabel={t('bo.watch.link_revoke')} onClose={() => setCut(null)}
          onOk={async () => { await s.api('bo_link_revoke', { p_id: cut.id }); changed() }} />
      )}
      {ask && (
        <Modal title={t('bo.watch.pay_ask')} sub={d?.shop_name} onClose={() => setAsk(false)} footer={
          <>
            <Button variant="ghost" onClick={() => setAsk(false)}>{t('bo.common.cancel')}</Button>
            <Button busy={act.busy} onClick={() => act.run(async () => { await s.api('bo_pay_ask', { p_client: id, p_periods: periods }); setAsk(false); changed() }, t('bo.watch.pay_asked'))}>{t('bo.watch.pay_ask')}</Button>
          </>
        }>
          <div className="space-y-3">
            <p className="text-[13.5px] text-body">{t('bo.watch.pay_ask_explain')}</p>
            <Field label={t('bo.watch.pay_periods')}>
              <input className="input num" type="number" min={1} max={60} value={periods} onChange={(e) => setPeriods(Math.max(1, Math.min(60, Number(e.target.value) || 1)))} />
            </Field>
          </div>
        </Modal>
      )}
      {mark && (
        <Modal title={t('bo.watch.pay_mark_title')} sub={`${d?.shop_name ?? ''} · ${money(num(mark.amount))}`} onClose={() => setMark(null)} footer={
          <>
            <Button variant="ghost" onClick={() => setMark(null)}>{t('bo.common.cancel')}</Button>
            <Button busy={act.busy} icon={<Check className="h-4 w-4" />}
              onClick={() => act.run(async () => { await s.api('bo_pay_paid', { p_id: mark.id, p_method: method }); setMark(null); changed() }, t('bo.watch.pay_marked'))}>{t('bo.watch.pay_mark')}</Button>
          </>
        }>
          <div className="space-y-3">
            <p className="text-[13.5px] text-body">{t('bo.watch.pay_mark_text')}</p>
            <Line label={t('bo.watch.col_until')}>{date(mark.until)}</Line>
            <Field label={t('bo.watch.pay_method')}>
              <select className="input" value={method} onChange={(e) => setMethod(e.target.value)}>
                {METHODS.map((m) => <option key={m} value={m}>{t(`bo.method.${m}`)}</option>)}
              </select>
            </Field>
          </div>
        </Modal>
      )}
    </Modal>
  )
}

export function Watch() {
  const { t, money, date } = useI18n()
  const s = useBo()
  const act = useAction()
  const remote = isRemote()
  const load = useLoad(() => (remote ? s.api<Row>('bo_supervision') : Promise.resolve(null)), [remote])
  const [facts, setFacts] = useState<ServerFacts | null>(null)
  const [view, setView] = useState<'all' | 'linked' | 'online'>('all')
  const [open, setOpen] = useState<string | null>(null)

  useEffect(() => { void serverFacts().then(setFacts) }, [])
  // The page keeps itself fresh: the shops visit every few minutes.
  useEffect(() => {
    if (!remote) return
    const timer = setInterval(() => load.reload(), 60_000)
    return () => clearInterval(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [remote])

  if (!remote) {
    return (
      <>
        <PageHead title={t('bo.watch.title')} sub={t('bo.watch.sub')} />
        <Empty icon={<Activity className="h-6 w-6" />} title={t('bo.watch.local_title')} sub={t('bo.watch.local_text')} />
      </>
    )
  }
  const d = load.data
  if (load.loading && !d) return <Spinner />
  if (load.error) return <Refused error={load.error} />
  if (!d) return null

  const decide = (q: Row, yes: boolean) => act.run(async () => {
    await s.api(yes ? 'bo_link_approve' : 'bo_link_refuse', { p_id: q.id })
    load.reload()
  }, yes ? t('bo.watch.approved') : t('bo.watch.refused'))
  const shops: Row[] = d.shops.filter((c: Row) => view === 'all' || (view === 'linked' ? !!c.link : !!c.link?.online))

  return (
    <>
      <PageHead title={t('bo.watch.title')} sub={t('bo.watch.sub')} />
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat tone="brand" label={t('bo.watch.linked')} value={d.totals.linked} sub={t('bo.watch.of_clients', { n: d.totals.clients })} />
        <Stat label={t('bo.watch.online')} value={d.totals.online} sub={t('bo.watch.online_sub')} />
        <Stat label={t('bo.watch.sales_today')} value={money(num(d.totals.sales_today))} sub={t('bo.watch.tickets_n', { n: num(d.totals.tickets_today) })} />
        <Stat label={t('bo.watch.pay_open')} value={d.totals.pay_open} />
      </div>

      {d.requests.length > 0 && (
        <Card className="mb-4 border-warn/40 p-4">
          <SectionTitle>{t('bo.watch.req_title')}</SectionTitle>
          <p className="mb-2 text-[13px] text-body">{t('bo.watch.req_explain')}</p>
          <ul className="divide-y divide-line">
            {d.requests.map((q: Row) => (
              <li key={q.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-2.5 text-[13.5px]">
                <span className="font-bold text-ink">{q.shop_name}</span>
                <span className="font-mono text-[13px]" dir="ltr">{q.device}</span>
                <Badge tone={q.why === 'again' ? 'warn' : 'brand'}>{t(`bo.watch.req_${q.why}`)}</Badge>
                <span className="min-w-0 flex-1 text-[12.5px] text-mute">{date(q.created_at, true)}</span>
                {s.can('clients.write') && (
                  <span className="flex gap-1">
                    <Button size="sm" busy={act.busy} icon={<Check className="h-4 w-4" />} onClick={() => decide(q, true)}>{t('bo.watch.approve')}</Button>
                    <Button size="sm" variant="ghost" busy={act.busy} icon={<X className="h-4 w-4" />} onClick={() => decide(q, false)}>{t('bo.watch.refuse')}</Button>
                  </span>
                )}
              </li>
            ))}
          </ul>
        </Card>
      )}

      <Card className="mb-4">
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 pt-4">
          <h2 className="text-[15px] font-extrabold text-ink">{t('bo.watch.shops_title')}</h2>
          <Seg value={view} onChange={setView} options={[
            { value: 'all', label: t('bo.watch.f_all') }, { value: 'linked', label: t('bo.watch.f_linked') }, { value: 'online', label: t('bo.watch.f_online') },
          ]} />
        </div>
        {shops.length === 0 ? <div className="p-4"><p className="text-[13.5px] text-mute">{t('bo.watch.none')}</p></div> : (
          <TableBox>
            <table className="w-full min-w-[820px] text-[13.5px]">
              <thead><tr className="border-b border-line text-[11.5px] uppercase tracking-wider text-mute">
                <th className="px-4 py-2.5 text-start font-bold">{t('bo.watch.col_shop')}</th>
                <th className="px-2 py-2.5 text-start font-bold">{t('bo.watch.col_link')}</th>
                <th className="px-2 py-2.5 text-end font-bold">{t('bo.watch.col_sales')}</th>
                <th className="px-2 py-2.5 text-end font-bold">{t('bo.watch.col_tickets')}</th>
                <th className="px-2 py-2.5 text-start font-bold">{t('bo.watch.col_until')}</th>
                <th className="px-2 py-2.5 text-start font-bold">{t('bo.watch.col_pay')}</th>
                <th className="px-4 py-2.5" />
              </tr></thead>
              <tbody>
                {shops.map((c: Row) => {
                  const today: Row | null = c.today ?? null
                  return (
                    <tr key={c.client_id} className="border-b border-line last:border-b-0">
                      <td className="px-4 py-2.5">
                        <button type="button" className="font-bold text-ink hover:text-brand" onClick={() => s.go('client', c.client_id)}>{c.shop_name}</button>
                        {c.city && <span className="text-mute"> · {c.city}</span>}
                      </td>
                      <td className="px-2 py-2.5"><LinkState link={c.link} /></td>
                      <td className="num px-2 py-2.5 text-end font-bold">{!c.watch ? <span className="font-normal text-mute">{t('bo.watch.not_watched')}</span> : today ? money(num(today.sales_total)) : '—'}</td>
                      <td className="num px-2 py-2.5 text-end">{c.watch && today ? num(today.tickets) : '—'}</td>
                      <td className="px-2 py-2.5"><StateBadge state={c.state} />{c.paid_until && <span className="ms-2 text-body">{date(c.paid_until)}</span>}</td>
                      <td className="px-2 py-2.5">{c.pay ? <Badge tone="warn">{t('bo.watch.pay_waiting', { amount: money(num(c.pay.amount)) })}</Badge> : c.saved_card ? <Badge tone="ok">{t('bo.watch.card_saved')}</Badge> : ''}</td>
                      <td className="px-4 py-2.5 text-end"><Button size="sm" variant="ghost" icon={<Eye className="h-4 w-4" />} onClick={() => setOpen(c.client_id)}>{t('bo.watch.see')}</Button></td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </TableBox>
        )}
      </Card>

      {facts && <ServerCard facts={facts} />}
      {open && <ShopWatch id={open} onClose={() => setOpen(null)} onChanged={load.reload} />}
    </>
  )
}
