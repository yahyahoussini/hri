// Fixed lists of codes for the owner's live view on their phone ("Ma boutique"): the refusal raised by the shop's own
// functions (db/local_150_live.sql), and the journal's line for the owner's switch.
export const families: Record<string, string[]> = {
  'err.': ['live_owner_only'],
  'audit.': ['live.gerant'],
}
