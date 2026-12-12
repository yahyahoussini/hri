// Two small helpers the screens share when they talk to a printer or a drawer:
// the sentence for a device fault, and the language tools a paper ticket is written with.
import { useMemo } from 'react'
import { DeviceError } from '../../lib/devices/print'
import type { PaperWords } from '../../lib/devices/ticketPaper'
import { useI18n, type T } from '../../lib/i18n'

/** One clear sentence for whatever a device call threw. */
export function deviceSentence(e: unknown, t: T): string {
  const fault = e instanceof DeviceError ? e.fault : 'failed'
  return t(`device.err.${fault}`)
}

export function usePaperWords(): PaperWords {
  const { t, money, qty, date, dir, lang } = useI18n()
  return useMemo(() => ({ t, money, qty: (n: number) => qty(n), date: (iso: string, withTime?: boolean) => date(iso, withTime), dir, lang }), [t, money, qty, date, dir, lang])
}
