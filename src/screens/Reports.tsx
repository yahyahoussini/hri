// Placeholder: this screen is being written.
import { useI18n } from '../lib/i18n'
import { Empty, PageHead } from '../ui/kit'

export default function Reports() {
  const { t } = useI18n()
  return (
    <div>
      <PageHead kicker={t('nav.group.steer')} title={t('nav.reports')} sub={t('nav.group.steer')} />
      <Empty title={t('nav.reports')} />
    </div>
  )
}
