// The help topics' texts, chosen by id (src/lib/help/topics.ts): a title and its steps each,
// and the names of the video languages shown on the panel.
import { HELP_IDS, helpKeys } from '../../src/lib/help/topics'
import { VIDEO_LANGS } from '../../src/lib/help/videos'

export const families: Record<string, string[]> = {
  'help.': HELP_IDS.flatMap((id) => { const k = helpKeys(id); return [k.title, ...k.steps] }).map((k) => k.slice('help.'.length)),
  'help.lang.': [...VIDEO_LANGS],
}
