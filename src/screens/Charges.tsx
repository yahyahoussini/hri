// Placeholder: this screen is being written.
import { useI18n } from '../lib/i18n'
import { Empty, PageHead } from '../ui/kit'

export default function Charges() {
  const { t } = useI18n()
  return (
    <div>
      <PageHead kicker={t('nav.group.money')} title={t('nav.charges')} sub={t('nav.group.money')} />
      <Empty title={t('nav.charges')} />
    </div>
  )
}
