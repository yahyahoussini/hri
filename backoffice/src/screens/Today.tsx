// What needs doing today, across all clients.
import { useState } from 'react'
import { CalendarCheck, Plus, Sparkles, Zap } from 'lucide-react'
import { ActivateBox } from './Activate'
import { useI18n } from '../../../src/lib/i18n'
import { Button, Card, Empty, Note, PageHead, Refused, Spinner, Stat, useAction, useLoad } from '../../../src/ui/kit'
import { buildDemoSet } from '../lib/demoSet'
import { boToday } from '../lib/store'
import { SectionTitle, StateBadge, useBo, type Row } from '../ui/bits'

/** Fills an empty back office with the made-up clients. */
export function ExamplesButton({ onDone, variant = 'secondary' }: { onDone: () => void; variant?: 'secondary' | 'soft' }) {
  const { t } = useI18n()
  const s = useBo()
  const act = useAction()
  if (!s.can('demo')) return null
  return (
    <Button variant={variant} busy={act.busy} icon={<Sparkles className="h-4 w-4" />} onClick={() => act.run(async () => {
      await s.api('bo_demo_load', { p_data: await buildDemoSet(boToday()) })
      await s.refresh()
      onDone()
    }, t('bo.demo.loaded'))}>{t('bo.demo.load')}</Button>
  )
}

function List({ title, rows, detail }: { title: string; rows: Row[] | null | undefined; detail: (r: Row) => string }) {
  const { t } = useI18n()
  const s = useBo()
  if (!rows) return null
  return (
    <Card className="p-4">
      <SectionTitle right={<span className="num text-[13px] font-bold text-mute">{rows.length}</span>}>{title}</SectionTitle>
      {rows.length === 0 ? <div className="py-2 text-[13.5px] text-mute">{t('bo.today.nothing')}</div> : (
        <ul className="divide-y divide-line">
          {rows.slice(0, 8).map((r) => (
            <li key={r.id}>
              <button type="button" onClick={() => s.go('client', r.id)} className="flex w-full items-center gap-3 py-2 text-start hover:text-brand">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[14px] font-bold text-ink">{r.shop_name}</span>
                  <span className="block truncate text-[12.5px] text-body">{r.city ? `${r.city} · ` : ''}{detail(r)}</span>
                </span>
                <StateBadge state={r.state} />
              </button>
            </li>
          ))}
          {rows.length > 8 && <li className="pt-2 text-[12.5px] text-mute">{t('bo.today.more', { n: rows.length - 8 })}</li>}
        </ul>
      )}
    </Card>
  )
}

export function Today() {
  const { t, money, date } = useI18n()
  const s = useBo()
  const q = useLoad(() => s.api<Row>('bo_todo'), [])
  const d = q.data
  const [activating, setActivating] = useState(false)

  const left = (r: Row) => r.days_left < 0 ? t('bo.common.days_ago', { n: -r.days_left }) : t('bo.common.days_left', { n: r.days_left })
  return (
    <div>
      <PageHead kicker={t('bo.nav.today')} title={t('bo.today.title', { name: s.me.name.split(' ')[0] })} sub={t('bo.today.sub')}
        actions={<>
          {s.can('licences.sign') && <Button icon={<Zap className="h-4 w-4" />} onClick={() => setActivating(true)}>{t('bo.activate.open')}</Button>}
          {s.can('clients.write') && <Button variant="secondary" icon={<Plus className="h-4 w-4" />} onClick={() => s.go('clients', 'new')}>{t('bo.clients.new')}</Button>}
        </>} />
      {q.error ? <Refused error={q.error} /> : !d ? <Spinner /> : d.clients === 0 ? (
        <Card>
          <Empty icon={<CalendarCheck className="h-6 w-6" />} title={t('bo.today.empty')} sub={t('bo.today.empty_sub')}
            action={<div className="flex flex-wrap justify-center gap-2">
              {s.can('clients.write') && <Button onClick={() => s.go('clients', 'new')}>{t('bo.clients.new')}</Button>}
              <ExamplesButton onDone={q.reload} />
            </div>} />
        </Card>
      ) : (
        <div className="space-y-4">
          {d.flags.no_key && <Note tone="brand">{t('bo.frame.no_key')}</Note>}
          {d.flags.publish_list && (
            <Note tone="warn">{t('bo.today.publish_list')} <button type="button" className="font-bold underline" onClick={() => s.go('licences')}>{t('bo.nav.licences')}</button></Note>
          )}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat tone="brand" label={t('bo.today.clients')} value={d.clients} />
            <Stat label={t('bo.today.ending')} value={d.ending.length} />
            <Stat label={t('bo.today.trials')} value={d.trials.length} />
            {d.collect ? <Stat label={t('bo.today.collect')} value={d.collect.length} /> : <Stat label={t('bo.today.no_backup')} value={d.no_backup.length} />}
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            <List title={t('bo.today.ending_title')} rows={d.ending} detail={(r) => `${t(`bo.kind.${r.kind}`)} · ${t('bo.common.until', { date: date(r.paid_until) })} · ${left(r)}`} />
            <List title={t('bo.today.collect_title')} rows={d.collect} detail={(r) => t('bo.today.owes', { amount: money(r.owed), date: date(r.owed_since) })} />
            <List title={t('bo.today.trials_title')} rows={d.trials} detail={(r) => `${t('bo.common.until', { date: date(r.paid_until) })} · ${left(r)}`} />
            <List title={t('bo.today.ended_title')} rows={d.ended} detail={(r) => `${t('bo.common.until', { date: date(r.paid_until) })} · ${left(r)}`} />
            <List title={t('bo.today.no_backup_title')} rows={d.no_backup} detail={(r) => r.last_backup_at ? t('bo.today.last_backup', { n: r.backup_days }) : t('bo.today.never_backup')} />
            <List title={t('bo.today.unsent_title')} rows={d.unsent} detail={(r) => r.licence_id ?? ''} />
            <List title={t('bo.today.to_make_title')} rows={d.to_make} detail={(r) => t(`bo.licstat.${r.licence_status}`)} />
          </div>
        </div>
      )}
      {activating && <ActivateBox onClose={() => setActivating(false)} onDone={q.reload} />}
    </div>
  )
}
