// The paper an employee signs when the month is paid: a receipt for the money, not an official payslip.
import { Printer } from 'lucide-react'
import { rpc } from '../../lib/api'
import { useI18n } from '../../lib/i18n'
import { useSession } from '../../lib/session'
import { Button, Modal, Refused, Spinner, useLoad } from '../../ui/kit'
import { PrintCopy, monthName } from '../charges/shared'
import { MonthLines } from './Forms'

function Sheet({ r }: { r: any }) {
  const { t, money, qty, date, lang } = useI18n()
  const shop = r.shop ?? {}
  const month = monthName(lang, r.month.month)
  return (
    <div className="mx-auto max-w-[640px] space-y-4 text-[13.5px] text-ink">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line pb-3">
        <div>
          <div className="text-[16px] font-extrabold">{shop.name}</div>
          {(shop.address || shop.city) && <div className="text-body">{[shop.address, shop.city].filter(Boolean).join(', ')}</div>}
          {shop.phone && <div className="num text-body" dir="ltr">{shop.phone}</div>}
        </div>
        <div className="text-end">
          <div className="text-[17px] font-extrabold">{t('staff.receipt_title')}</div>
          <div className="text-body">{month}</div>
        </div>
      </div>
      <div className="rounded-btn border border-warn px-3 py-2 text-[12.5px] font-bold text-warn">{t('staff.receipt_not_payslip')}</div>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-1">
        <dt className="text-body">{t('staff.name')}</dt><dd className="font-bold">{r.employee.name}</dd>
        {r.employee.job && <><dt className="text-body">{t('staff.job')}</dt><dd>{r.employee.job}</dd></>}
        <dt className="text-body">{t('staff.paid_on')}</dt><dd className="num">{date(r.paid_on)}</dd>
        <dt className="text-body">{t('charges.paid_how')}</dt><dd>{r.method ? t(`charges.method_${r.method}`) : '—'}</dd>
        {r.paid_by_name && <><dt className="text-body">{t('staff.paid_by')}</dt><dd>{r.paid_by_name}</dd></>}
      </dl>
      <MonthLines m={r.month} />
      {r.entries.length > 0 && (
        <div>
          <div className="mb-1 text-[11px] font-bold uppercase tracking-wider text-mute">{t('staff.receipt_entries')}</div>
          <ul className="divide-y divide-line rounded-btn border border-line">
            {r.entries.map((e: any, i: number) => (
              <li key={i} className="flex justify-between gap-3 px-3 py-1.5">
                <span><span className="num text-body">{date(e.date)}</span> · {t(`staff.kind_${e.kind}`)}</span>
                <span className="num whitespace-nowrap">{e.kind === 'absence' || e.kind === 'days' ? t('staff.n_days', { n: qty(e.qty) }) : money(e.amount)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <p className="font-bold">{t('staff.receipt_received', { name: r.employee.name, amount: money(r.paid), month })}</p>
      <div className="grid grid-cols-2 gap-6 pt-2">
        <div className="h-24 rounded-btn border border-dashed border-line p-2 text-[12px] text-body">{t('staff.sign_employee')}</div>
        <div className="h-24 rounded-btn border border-dashed border-line p-2 text-[12px] text-body">{t('staff.sign_employer')}</div>
      </div>
    </div>
  )
}

export function Receipt({ employee, month, onClose }: { employee: string; month: string; onClose: () => void }) {
  const { t } = useI18n()
  const s = useSession()
  const r = useLoad(() => rpc('salary_receipt', { p_org: s.org, p_employee: employee, p_month: month }), [s.org, employee, month])
  const d = r.data as any
  return (
    <Modal wide title={t('staff.receipt_title')} sub={t('staff.receipt_sub')} onClose={onClose}
      footer={<>
        <Button variant="ghost" onClick={onClose}>{t('common.back')}</Button>
        <Button icon={<Printer className="h-4 w-4" />} disabled={!d} onClick={() => window.print()}>{t('common.print')}</Button>
      </>}>
      {r.error ? <Refused error={r.error} /> : !d ? <Spinner /> : <>
        <Sheet r={d} />
        <PrintCopy sheet><div className="p-6"><Sheet r={d} /></div></PrintCopy>
      </>}
    </Modal>
  )
}
