// Placeholder: this screen is being written.
import { useI18n } from '../lib/i18n'
import { Empty, PageHead } from '../ui/kit'

export default function Staff() {
  const { t } = useI18n()
  return (
    <div>
      <PageHead kicker={t('nav.group.people')} title={t('nav.staff')} sub={t('nav.group.people')} />
      <Empty title={t('nav.staff')} />
    </div>
  )
}
