// Analytics across all clients: where they stand, revenue, new and lost clients, parts taken, cities, backups.
import { useState } from 'react'
import { useI18n } from '../../../src/lib/i18n'
import { Card, PageHead, Refused, Seg, Spinner, Stat, useLoad } from '../../../src/ui/kit'
import { KINDS, PARTS, SectionTitle, useBo, type Row } from '../ui/bits'
import { Bars, Columns, NumberTable, monthLabel } from '../ui/charts'

export function Analytics() {
  const { t, money, date } = useI18n()
  const s = useBo()
  const [months, setMonths] = useState<'6' | '12' | '24'>('12')
  const q = useLoad(() => s.api<Row>('bo_analytics', { p_months: Number(months) }), [months])
  const d = q.data
  if (q.error) return <Refused error={q.error} />
  if (!d) return <Spinner />
  const c = d.counts
  const n = (v: unknown) => Number(v ?? 0)
  const states = ['active', 'trial', 'grace', 'ended', 'stopped', 'lost'] as const

  return (
    <div>
      <PageHead kicker={t('bo.nav.analytics')} title={t('bo.analytics.title')} sub={t('bo.analytics.sub')}
        actions={<Seg value={months} onChange={setMonths} options={[{ value: '6', label: t('bo.analytics.months', { n: 6 }) }, { value: '12', label: t('bo.analytics.months', { n: 12 }) }, { value: '24', label: t('bo.analytics.months', { n: 24 }) }]} />} />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat tone="brand" label={t('bo.analytics.clients')} value={c.total} sub={t('bo.analytics.live', { n: d.live_clients })} />
        <Stat label={t('bo.state.active')} value={c.active} />
        <Stat label={t('bo.state.trial')} value={c.trial} />
        <Stat label={t('bo.analytics.late_pay')} value={c.late_pay} />
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card className="p-4">
          <SectionTitle>{t('bo.analytics.revenue')}</SectionTitle>
          <Columns items={d.months.map((m: Row) => ({ month: m.month, value: n(m.revenue), text: money(m.revenue, false) }))} />
          <NumberTable head={[t('bo.common.month'), t('bo.money.received'), t('bo.analytics.recurring')]}
            rows={d.months.map((m: Row) => [monthLabel(m.month), money(m.revenue), money(m.recurring)])} />
        </Card>
        <Card className="p-4">
          <SectionTitle>{t('bo.analytics.recurring_title')}</SectionTitle>
          <Columns items={d.months.map((m: Row) => ({ month: m.month, value: n(m.recurring), text: money(m.recurring, false) }))} />
          <NumberTable head={[t('bo.common.month'), t('bo.analytics.new'), t('bo.analytics.lost')]}
            rows={d.months.map((m: Row) => [monthLabel(m.month), m.new, m.lost])} />
        </Card>
        <Card className="p-4">
          <SectionTitle>{t('bo.analytics.states')}</SectionTitle>
          <Bars items={states.map((st) => ({ label: t(`bo.state.${st}`), value: n(c[st]) }))} empty={t('bo.clients.empty')} />
          <NumberTable head={[t('bo.clients.col_state'), t('bo.analytics.count')]} rows={states.map((st) => [t(`bo.state.${st}`), c[st]])} />
        </Card>
        <Card className="p-4">
          <SectionTitle>{t('bo.analytics.kinds')}</SectionTitle>
          <Bars items={KINDS.map((k) => ({ label: t(`bo.kind.${k}`), value: n(d.kinds.find((x: Row) => x.kind === k)?.count) }))} empty={t('bo.clients.empty')} />
          <NumberTable head={[t('bo.contract.kind'), t('bo.analytics.count')]} rows={d.kinds.map((x: Row) => [t(`bo.kind.${x.kind}`), x.count])} />
        </Card>
        <Card className="p-4">
          <SectionTitle>{t('bo.analytics.parts')}</SectionTitle>
          <Bars items={PARTS.map((p) => ({ label: t(`bo.part.${p}`), value: n(d.parts.find((x: Row) => x.part === p)?.count) }))} empty={t('bo.clients.empty')} />
          <NumberTable head={[t('bo.contract.parts'), t('bo.analytics.count')]} rows={d.parts.map((x: Row) => [t(`bo.part.${x.part}`), x.count])} />
        </Card>
        <Card className="p-4">
          <SectionTitle>{t('bo.analytics.cities')}</SectionTitle>
          <Bars items={d.cities.map((x: Row) => ({ label: x.city || t('bo.analytics.no_city'), value: n(x.count) }))} empty={t('bo.clients.empty')} />
          <NumberTable head={[t('bo.clients.col_city'), t('bo.analytics.count')]} rows={d.cities.map((x: Row) => [x.city || t('bo.analytics.no_city'), x.count])} />
        </Card>
        <Card className="p-4">
          <SectionTitle>{t('bo.analytics.ending')}</SectionTitle>
          <NumberTable head={[t('bo.clients.col_shop'), t('bo.contract.paid_until'), t('bo.analytics.days_left')]}
            rows={d.ending.map((x: Row) => [<button key={x.id} type="button" className="font-semibold hover:text-brand" onClick={() => s.go('client', x.id)}>{x.shop_name}</button>, date(x.paid_until), x.days_left])} />
          {d.ending.length === 0 && <div className="py-2 text-[13.5px] text-mute">{t('bo.today.nothing')}</div>}
        </Card>
        <Card className="p-4">
          <SectionTitle>{t('bo.analytics.backups')}</SectionTitle>
          <Bars items={d.backups.filter((x: Row) => x.days !== null).map((x: Row) => ({ label: x.shop_name, value: n(x.days), text: t('bo.common.days', { n: x.days }) }))}
            empty={t('bo.analytics.no_backups')} />
          <NumberTable head={[t('bo.clients.col_shop'), t('bo.backups.last')]}
            rows={d.backups.map((x: Row) => [x.shop_name, x.last_backup_at ? t('bo.common.days_ago', { n: x.days }) : t('bo.today.never_backup')])} />
        </Card>
      </div>
    </div>
  )
}
