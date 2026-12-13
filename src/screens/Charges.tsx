// Charges & factures: the recurring bills to pay, and every expense of the shop by period.
import { useState } from 'react'
import { Plus } from 'lucide-react'
import { useI18n } from '../lib/i18n'
import { Button, PageHead, Seg } from '../ui/kit'
import { Bills } from './charges/Bills'
import { ExpenseForm } from './charges/ExpenseForm'
import { Expenses } from './charges/Expenses'
import { HelpButton } from '../ui/Help'

type Tab = 'bills' | 'expenses'

export default function Charges() {
  const { t } = useI18n()
  const [tab, setTab] = useState<Tab>('bills')
  const [add, setAdd] = useState(false)
  const [tick, setTick] = useState(0)
  return (
    <div>
      <PageHead kicker={t('nav.group.money')} title={t('nav.charges')} sub={t('charges.sub')} help={<HelpButton id="charges" />}
        actions={<>
          <Seg value={tab} onChange={setTab} options={[{ value: 'bills', label: t('charges.tab_bills') }, { value: 'expenses', label: t('charges.tab_expenses') }]} />
          <Button icon={<Plus className="h-4 w-4" />} onClick={() => setAdd(true)}>{t('charges.add_expense')}</Button>
        </>} />
      {tab === 'bills' ? <Bills key={tick} /> : <Expenses key={tick} />}
      {add && <ExpenseForm onClose={() => setAdd(false)} onDone={() => { setAdd(false); setTab('expenses'); setTick((x) => x + 1) }} />}
    </div>
  )
}
