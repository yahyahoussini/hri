// Fixed lists of codes for several tills and a phone on one shop's data: refusals raised by the shop's own
// functions (db/local_20261213000100_tills.sql) and by src/lib/local/tills.ts, what a device's join can end on,
// and the journal's lines for a device linked, removed, an annex's sale and its credit over the ceiling.
export const families: Record<string, string[]> = {
  'err.': ['mesh_not_allowed', 'mesh_limit', 'mesh_unknown', 'mesh_bad_copy', 'mesh_other_shop', 'mesh_main_only', 'mesh_no_server',
    'mesh_not_linked', 'mesh_unreachable', 'mesh_answer', 'mesh_busy'],
  'tills.join_': ['bad_code', 'unknown_code', 'wrong_code', 'limit', 'refused', 'expired', 'no_server', 'unreachable'],
  'audit.': ['mesh.paired', 'mesh.removed', 'mesh.sale', 'mesh.over_limit'],
}
