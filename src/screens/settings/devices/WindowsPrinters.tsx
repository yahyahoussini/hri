// The printers installed in Windows, one big button each (the desktop program only): the one picked takes the tickets
// straight, with no window. Looked for again each time the list is shown, and on demand.
import { useCallback, useEffect, useState } from 'react'
import { Check, Printer, RefreshCw } from 'lucide-react'
import { windowsPrinters } from '../../../lib/devices/transport'
import { useI18n } from '../../../lib/i18n'
import { Button, Note, cx } from '../../../ui/kit'

export function WindowsPrinters({ chosen, onPick }: { chosen: string | null; onPick: (name: string) => void }) {
  const { t } = useI18n()
  const [list, setList] = useState<Array<{ name: string; label: string }> | null>(null)
  const look = useCallback(async () => setList(await windowsPrinters()), [])
  useEffect(() => { void look() }, [look])
  if (!list) return null
  return (
    <div data-windows-printers="">
      <p className="mb-1.5 text-[13px] font-bold text-ink">{t('desk.spool_pick')}</p>
      {list.length === 0 ? <Note tone="warn">{t('desk.spool_none')}</Note> : (
        <div className="flex flex-wrap gap-2">
          {list.map((p) => (
            <button key={p.name} type="button" aria-pressed={chosen === p.name} onClick={() => onPick(p.name)}
              className={cx('inline-flex items-center gap-2 rounded-btn border-2 px-4 py-2.5 text-[14px] font-extrabold', chosen === p.name ? 'border-brand bg-brand-tint text-brand' : 'border-line bg-white text-ink')}>
              {chosen === p.name ? <Check className="h-4 w-4" /> : <Printer className="h-4 w-4" />}<span dir="auto">{p.label}</span>
            </button>
          ))}
        </div>
      )}
      <Button size="sm" variant="ghost" className="mt-2" icon={<RefreshCw className="h-4 w-4" />} onClick={() => void look()}>{t('desk.spool_again')}</Button>
    </div>
  )
}
