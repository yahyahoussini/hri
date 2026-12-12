// Placeholder: this tab is being written.
import { useI18n } from '../../lib/i18n'
import { Empty } from '../../ui/kit'

export default function ReportsSettings() {
  const { t } = useI18n()
  return <Empty title={t('settings.tab_reports')} />
}
