// All texts in one table: key → [français, العربية, English].
// One file per part of the program, so each part keeps its own words.
import { BASE, type Row } from './dict/base'
import { BUY } from './dict/buy'
import { CODES } from './dict/codes'
import { CREDITX } from './dict/creditx'
import { DEVX } from './dict/devx'
import { GUARDX } from './dict/guardx'
import { HELP } from './dict/help'
import { LINK } from './dict/link'
import { LIVE } from './dict/live'
import { LOCAL } from './dict/local'
import { MONEY } from './dict/money'
import { OFFERS } from './dict/offers'
import { PIC } from './dict/pic'
import { REORDER } from './dict/reorder'
import { PROMO } from './dict/promo'
import { SCREENS } from './dict/screens'
import { SHELL } from './dict/shell'
import { STEER } from './dict/steer'
import { STOCKX } from './dict/stockx'
import { TILLS } from './dict/tills'
import { TILLX } from './dict/tillx'
import { TILLFAST } from './dict/tillfast'
import { UX } from './dict/ux'

export type { Row }
export const DICT: Record<string, Row> = { ...BASE, ...SCREENS, ...CODES, ...SHELL, ...BUY, ...MONEY, ...STEER, ...STOCKX, ...TILLX, ...LOCAL, ...CREDITX, ...DEVX, ...GUARDX, ...UX, ...LINK, ...PIC, ...TILLFAST, ...OFFERS, ...TILLS, ...LIVE, ...REORDER, ...PROMO, ...HELP }
