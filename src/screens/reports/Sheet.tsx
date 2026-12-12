// The report on an A4 sheet: shown only on paper (window.print()).
import { useI18n } from '../../lib/i18n'
import { headlineLines, levelRows, pct, periodTitle, type Figures, type Kind } from './text'

export default function Sheet({ f, kind, shop }: { f: Figures; kind: Kind; shop: string }) {
  const { t, tt, lang, money, qty, nm, date } = useI18n()
  const lines = headlineLines(lang, f)
  const levels = levelRows(f)
  const block = 'mb-5 break-inside-avoid'
  const th = 'border-b border-ink py-1 text-start font-bold'
  const td = 'border-b border-line py-1'
  return (
    <div className="print-sheet hidden bg-white p-[12mm] text-[11pt] text-ink print:block">
      <header className="mb-6 flex items-end justify-between border-b-2 border-ink pb-3">
        <div>
          <div className="text-[18pt] font-extrabold">{shop}</div>
          <div className="text-[13pt] font-bold">{periodTitle(lang, kind, f.from, f.to)}</div>
          {f.running && <div className="text-[10pt]">{t('rep.running')}</div>}
        </div>
        <div className="text-end text-[9pt]">{t('rep.printed_on', { date: date(new Date().toISOString(), true) })}</div>
      </header>

      <section className={block}>
        <h2 className="mb-1 text-[12pt] font-extrabold">{t('rep.sec.summary')}</h2>
        <table className="w-full">
          <tbody>
            {lines.map(([l, v, c]) => <tr key={l}><td className={td}>{l}</td><td className={`${td} num text-end font-bold`}>{v}</td><td className={`${td} num w-[22mm] text-end`} dir="ltr">{c}</td></tr>)}
          </tbody>
        </table>
      </section>

      <div className="grid grid-cols-2 gap-6">
        <section className={block}>
          <h2 className="mb-1 text-[12pt] font-extrabold">{t('rep.sec.methods')}</h2>
          <table className="w-full"><tbody>
            {Object.entries(f.sales.by_method ?? {}).map(([k, v]) => <tr key={k}><td className={td}>{t(`method.${k}`)}</td><td className={`${td} num text-end`}>{money(v)}</td></tr>)}
          </tbody></table>
        </section>
        <section className={block}>
          <h2 className="mb-1 text-[12pt] font-extrabold">{t('rep.sec.families')}</h2>
          <table className="w-full"><tbody>
            {f.sales.by_family.map((x, i) => <tr key={i}><td className={td}>{nm(x) || t('rep.no_family')}</td><td className={`${td} num text-end`}>{money(x.total)}</td></tr>)}
          </tbody></table>
        </section>
      </div>

      <section className={block}>
        <h2 className="mb-1 text-[12pt] font-extrabold">{t('rep.sec.top')}</h2>
        <table className="w-full">
          <thead><tr><th className={th}>{t('rep.col.product')}</th><th className={`${th} text-end`}>{t('rep.col.qty')}</th><th className={`${th} text-end`}>{t('common.amount')}</th></tr></thead>
          <tbody>{f.sales.top_amount.map((x, i) => <tr key={i}><td className={td}>{nm(x)}</td><td className={`${td} num text-end`}>{qty(x.qty, x.unit)}</td><td className={`${td} num text-end`}>{money(x.total)}</td></tr>)}</tbody>
        </table>
      </section>

      <div className="grid grid-cols-2 gap-6">
        <section className={block}>
          <h2 className="mb-1 text-[12pt] font-extrabold">{t('rep.sec.cashiers')}</h2>
          <table className="w-full"><tbody>
            {f.sales.by_cashier.map((x, i) => <tr key={i}><td className={td}>{x.name}</td><td className={`${td} num text-end`}>{t('rep.n_tickets', { n: x.tickets })}</td><td className={`${td} num text-end`}>{money(x.total)}</td></tr>)}
          </tbody></table>
        </section>
        <section className={block}>
          <h2 className="mb-1 text-[12pt] font-extrabold">{t('rep.sec.charges')}</h2>
          <table className="w-full"><tbody>
            {f.charges.by_category.map((x) => <tr key={x.category}><td className={td}>{tt(`expense.${x.category}`, x.category)}</td><td className={`${td} num text-end`}>{money(x.amount)}</td></tr>)}
          </tbody></table>
        </section>
      </div>

      {levels.length > 0 && (
        <section className={block}>
          <h2 className="mb-1 text-[12pt] font-extrabold">{t('rep.sec.levels')}</h2>
          <table className="w-full">
            <thead><tr><th className={th}>{t('rep.col.level')}</th><th className={`${th} text-end`}>{t('rep.line.tickets')}</th><th className={`${th} text-end`}>{t('common.amount')}</th><th className={`${th} text-end`}>{t('rep.col.share')}</th>
              {levels[0].margin !== undefined && <th className={`${th} text-end`}>{t('rep.line.margin')}</th>}{levels[0].margin !== undefined && <th className={`${th} text-end`}>{t('rep.col.margin_pct')}</th>}</tr></thead>
            <tbody>{levels.map((x) => (
              <tr key={x.level}><td className={td}>{t(`level.${x.level}`)}</td><td className={`${td} num text-end`}>{x.tickets}</td><td className={`${td} num text-end`}>{money(x.total)}</td><td className={`${td} num text-end`} dir="ltr">{pct(lang, x.share)}</td>
                {x.margin !== undefined && <td className={`${td} num text-end`}>{money(x.margin)}</td>}{x.margin_pct !== undefined && <td className={`${td} num text-end`} dir="ltr">{pct(lang, x.margin_pct)}</td>}</tr>
            ))}</tbody>
          </table>
        </section>
      )}

      {f.till.sessions.length > 0 && (
        <section className={block}>
          <h2 className="mb-1 text-[12pt] font-extrabold">{t('rep.sec.till')}</h2>
          <table className="w-full">
            <thead><tr><th className={th}>Z</th><th className={`${th} text-end`}>{t('z.expected')}</th><th className={`${th} text-end`}>{t('z.counted')}</th><th className={`${th} text-end`}>{t('z.difference')}</th></tr></thead>
            <tbody>{f.till.sessions.map((x) => <tr key={`${x.register}-${x.z_no}`}><td className={td}>{x.z_no} · {x.register}</td><td className={`${td} num text-end`}>{money(x.expected)}</td><td className={`${td} num text-end`}>{money(x.counted)}</td><td className={`${td} num text-end`}>{money(x.difference)}</td></tr>)}</tbody>
          </table>
        </section>
      )}
      {f.journal_code && <div className="mt-3 text-[9pt] text-body" data-journal-code>{t('guardx.journal_code', { code: f.journal_code })}</div>}
    </div>
  )
}
