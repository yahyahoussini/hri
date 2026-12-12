// All texts in one table: key → [français, العربية, English].
import { BASE, type Row } from './dict/base'
import { CODES } from './dict/codes'
import { SCREENS } from './dict/screens'

export const DICT: Record<string, Row> = { ...BASE, ...SCREENS, ...CODES }
