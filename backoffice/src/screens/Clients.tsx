// All clients: search, filters, and the way to add one.
import { useEffect, useState } from 'react'
import { Plus, Search, Users } from 'lucide-react'
import { useI18n } from '../../../src/lib/i18n'
import { Button, Card, Empty, PageHead, Refused, Spinner, useLoad } from '../../../src/ui/kit'
import { ContractLine, KINDS, StateBadge, TodoBadge, TODOS, useBo, type Row } from '../ui/bits'
import { NewClient } from './NewClient'
import { ExamplesButton } from './Today'

/** Rows drawn at first: with hundreds of clients, the rest comes on demand (search finds them all). */
const PAGE = 100

const STATE_FILTERS = ['trial', 'active', 'grace', 'ended', 'stopped', 'lost'] as const

export function Clients() {
  const { t, money } = useI18n()
  const s = useBo()
  const [q, setQ] = useState('')
  const [state, setState] = useState('')
  const [city, setCity] = useState('')
  const [kind, setKind] = useState('')
  const [todo, setTodo] = useState('')
  const [ending, setEnding] = useState(false)
  const [late, setLate] = useState(false)
  const [adding, setAdding] = useState(s.param === 'new')
  const [typed, setTyped] = useState('')
  const [shown, setShown] = useState(PAGE)
  useEffect(() => { const h = setTimeout(() => setQ(typed), 200); return () => clearTimeout(h) }, [typed])

  const filter = { q, state, city, kind, todo, ending, late }
  const list = useLoad(() => s.api<Row>('bo_clients', { p_filter: filter }), [q, state, city, kind, todo, ending, late])
  const money_ = s.can('money')
  const d = list.data

  const select = (label: string, value: string, set: (v: string) => void, options: Array<[string, string]>) => (
    <select className="input w-auto min-w-[130px]" aria-label={label} value={value} onChange={(e) => set(e.target.value)}>
      <option value="">{label}</option>
      {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
    </select>
  )

  return (
    <div>
      <PageHead kicker={t('bo.nav.clients')} title={t('bo.clients.title')} sub={d ? t('bo.clients.count', { n: d.total }) : undefined}
        actions={s.can('clients.write') ? <Button icon={<Plus className="h-4 w-4" />} onClick={() => setAdding(true)}>{t('bo.clients.new')}</Button> : undefined} />
      <Card className="mb-4 p-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[200px] flex-1">
            <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-mute" />
            <input className="input ps-9" value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={t('bo.clients.search')} aria-label={t('bo.clients.search')} />
          </div>
          {select(t('bo.clients.f_state'), state, setState, STATE_FILTERS.map((x) => [x, t(`bo.state.${x}`)]))}
          {select(t('bo.clients.f_kind'), kind, setKind, KINDS.map((x) => [x, t(`bo.kind.${x}`)]))}
          {d && d.cities.length > 1 && select(t('bo.clients.f_city'), city, setCity, d.cities.map((c: string) => [c, c]))}
          {select(t('bo.clients.f_todo'), todo, setTodo, TODOS.filter((x) => money_ || x !== 'collect').map((x) => [x, t(`bo.todo.${x}`)]))}
          <label className="flex items-center gap-1.5 text-[13px] font-semibold text-body"><input type="checkbox" checked={ending} onChange={(e) => setEnding(e.target.checked)} />{t('bo.clients.f_ending')}</label>
          {money_ && <label className="flex items-center gap-1.5 text-[13px] font-semibold text-body"><input type="checkbox" checked={late} onChange={(e) => setLate(e.target.checked)} />{t('bo.clients.f_late')}</label>}
        </div>
      </Card>

      {list.error ? <Refused error={list.error} /> : !d ? <Spinner /> : d.total === 0 ? (
        <Card>
          <Empty icon={<Users className="h-6 w-6" />} title={t('bo.clients.empty')} sub={t('bo.today.empty_sub')}
            action={<div className="flex flex-wrap justify-center gap-2">
              {s.can('clients.write') && <Button onClick={() => setAdding(true)}>{t('bo.clients.new')}</Button>}
              <ExamplesButton onDone={list.reload} />
            </div>} />
        </Card>
      ) : d.clients.length === 0 ? (
        <Card><Empty title={t('bo.clients.none_match')} /></Card>
      ) : (
        <Card className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-[13.5px]">
            <thead>
              <tr className="border-b border-line text-[11.5px] uppercase tracking-wider text-mute">
                <th className="px-4 py-2.5 text-start font-bold">{t('bo.clients.col_shop')}</th>
                <th className="px-2 py-2.5 text-start font-bold">{t('bo.clients.col_city')}</th>
                <th className="px-2 py-2.5 text-start font-bold">{t('bo.clients.col_contract')}</th>
                <th className="px-2 py-2.5 text-start font-bold">{t('bo.clients.col_state')}</th>
                {money_ && <th className="px-2 py-2.5 text-end font-bold">{t('bo.clients.col_owed')}</th>}
                <th className="px-4 py-2.5 text-start font-bold">{t('bo.clients.col_todo')}</th>
              </tr>
            </thead>
            <tbody>
              {d.clients.slice(0, shown).map((c: Row) => (
                <tr key={c.id} className="cursor-pointer border-b border-line last:border-b-0 hover:bg-panel/60" onClick={() => s.go('client', c.id)}>
                  <td className="px-4 py-2.5">
                    <button type="button" className="text-start font-bold text-ink hover:text-brand" onClick={(e) => { e.stopPropagation(); s.go('client', c.id) }}>{c.shop_name}</button>
                    <div className="text-[12px] text-mute">{c.owner_name ?? ''}{c.is_demo ? ` · ${t('bo.demo.badge')}` : ''}</div>
                  </td>
                  <td className="px-2 py-2.5 text-body">{c.city ?? '—'}</td>
                  <td className="px-2 py-2.5 text-body"><ContractLine c={c} /></td>
                  <td className="px-2 py-2.5"><StateBadge state={c.state} /></td>
                  {money_ && <td className={`num px-2 py-2.5 text-end font-bold ${c.pay_late ? 'text-bad' : 'text-ink'}`}>{Number(c.owed) > 0 ? money(c.owed) : '—'}</td>}
                  <td className="px-4 py-2.5"><TodoBadge todo={c.todo} /></td>
                </tr>
              ))}
            </tbody>
          </table>
          {d.clients.length > shown && (
            <button type="button" className="w-full border-t border-line py-2.5 text-[13px] font-bold text-brand" onClick={() => setShown(shown + PAGE * 4)}>
              {t('bo.today.more', { n: d.clients.length - shown })}
            </button>
          )}
        </Card>
      )}
      {adding && <NewClient onClose={() => { setAdding(false); list.reload() }} onOpen={(id) => { setAdding(false); s.go('client', id) }} />}
    </div>
  )
}
