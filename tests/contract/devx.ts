// Fixed lists of codes for the devices' guided set-up.
export const families: Record<string, string[]> = {
  'devx.step_': ['printer', 'drawer', 'scanner', 'card', 'printer_sub', 'drawer_sub', 'scanner_sub', 'card_sub'],
  'devx.sum_': ['printer_ok', 'printer_none', 'drawer_ok', 'drawer_none', 'scanner_ok', 'scanner_none', 'card_ok', 'card_none'],
  'devx.status_': ['checking', 'ready', 'spool', 'off', 'windows'],
  'devx.layout_': ['us_shift', 'azerty', 'arabic'],
}
